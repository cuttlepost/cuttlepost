import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { handleInbound } from "../src/email/inbound";
import type { ReplyAuth } from "../src/types";
import * as q from "../src/db/queries";
import { utf8 } from "../src/lib/bytes";
import { encryptDestination } from "../src/lib/crypto";
import { extractDisplayName, sanitizeDisplay } from "../src/lib/mail/from-format";
import { insertAfterBodyTag } from "../src/lib/mail/html-insert";
import { parseMime } from "../src/lib/mail/mime";
import { decodeWords } from "postal-mime";
import { resetDb } from "./helpers";

const DB = () => env.DB as D1Database;
const ALIAS = "shop@cuttlepost.com";

function mkMessage(raw: string | Uint8Array<ArrayBuffer>, from = "alice@store.com", to = ALIAS) {
  return { from, to, headers: new Headers(), raw: new Response(raw).body!, rawSize: raw.length,
    setReject: vi.fn(), forward: vi.fn(), reply: vi.fn() } as unknown as ForwardableEmailMessage;
}
async function forward(raw: string | Uint8Array<ArrayBuffer>, from?: string, to?: string, auth?: ReplyAuth, vars: object = {}) {
  const sent: any[] = [];
  await handleInbound(mkMessage(raw, from, to), { ...env, SES_ACCESS_KEY_ID: "AKIA", SES_SECRET_ACCESS_KEY: "s", SES_REGION: "us-east-1",
    __sesSend: async (_c: unknown, m: any) => { sent.push(m); return "mid"; }, ...vars } as any, auth);
  return sent;
}
const lastEvent = () => DB().prepare("SELECT type, detail FROM events ORDER BY id DESC LIMIT 1").first<{ type: string; detail: string | null }>();
const headersOf = (sent: any) => parseMime(utf8(atob(sent.rawBase64))).headers;

beforeEach(async () => {
  await resetDb(DB());
  await q.createDomain(DB(), "cuttlepost.com", "real@me.com");
  await q.autoCreateAlias(DB(), 1, "shop", ALIAS);
});

// Both forwarding paths: raw header rewrite ("off") and the full rebuild ("on").
describe.each(["off", "on"])("forwarding with inline actions %s", (pref) => {
  beforeEach(async () => { await DB().prepare("UPDATE users SET inline_actions_pref=? WHERE id=1").bind(pref).run(); });

  test("headers that make a mail client answer past the alias are removed", async () => {
    const [sent] = await forward([
      "From: Alice <alice@store.com>", `To: ${ALIAS}`, "Subject: Hi", "X-Custom: keep",
      "Disposition-Notification-To: alice@store.com", "return-receipt-to: alice@store.com",
      "X-Confirm-Reading-To: alice@store.com", "Generate-Delivery-Report: alice@store.com",
      "Errors-To: alice@store.com", "Mail-Reply-To: alice@store.com", "Mail-Followup-To: alice@store.com",
      "Resent-Reply-To: alice@store.com",
      "", "hello", "",
    ].join("\r\n"));
    const names = headersOf(sent).map((h) => h.name.toLowerCase());
    for (const name of ["disposition-notification-to", "return-receipt-to", "x-confirm-reading-to", "generate-delivery-report",
      "errors-to", "mail-reply-to", "mail-followup-to", "resent-reply-to"]) expect(names).not.toContain(name);
    expect(names).toContain("x-custom");
    expect(headersOf(sent).filter((h) => h.name.toLowerCase() === "reply-to").map((h) => h.value).join()).toContain("shop+alice=store.com@cuttlepost.com");
  });

  test("headers that mail services obey as commands are removed", async () => {
    const [sent] = await forward([
      "From: Alice <alice@store.com>", `To: ${ALIAS}`, "Subject: Hi", "X-Custom: keep",
      "X-SES-CONFIGURATION-SET: someone-elses", "X-SES-MESSAGE-TAGS: a=b", "Resend-Idempotency-Key: x",
      "X-MC-Track: opens", 'X-SMTPAPI: {"to":["victim@example.net"]}', "X-Mailgun-Recipient-Variables: {}",
      "", "hello", "",
    ].join("\r\n"));
    const names = headersOf(sent).map((h) => h.name.toLowerCase());
    expect(names.filter((n) => /^(x-ses-|x-mc-|x-mailgun-|x-smtpapi|resend-)/.test(n))).toEqual([]);
    expect(names).toContain("x-custom");
  });

  test("only an authenticated sender becomes a contact the alias can reply to", async () => {
    const mail = (from: string) => [`From: ${from}`, `To: ${ALIAS}`, "Subject: Hi", "", "hello", ""].join("\r\n");
    const known = (address: string) => q.hasPriorInbound(DB(), 1, address);

    // Forwarded either way, but nothing vouches for these sending addresses.
    expect(await forward(mail("a@one.example"), "a@one.example")).toHaveLength(1);
    expect(await forward(mail("b@two.example"), "b@two.example", ALIAS, { spf: "FAIL", dmarc: "FAIL" })).toHaveLength(1);
    // DMARC vouches for the From header, which names someone else here.
    expect(await forward(mail("real@evil.example"), "c@three.example", ALIAS, { spf: "FAIL", dmarc: "PASS" })).toHaveLength(1);
    for (const address of ["a@one.example", "b@two.example", "c@three.example"]) expect(await known(address)).toBe(false);

    await forward(mail("Dee <d@four.example>"), "d@four.example", ALIAS, { spf: "PASS", dmarc: "FAIL" });
    await forward(mail("Eve <E@five.example>"), "e@five.example", ALIAS, { spf: "FAIL", dmarc: "PASS" });
    expect(await known("d@four.example")).toBe(true);
    expect(await known("e@five.example")).toBe(true);

    // A later unauthenticated message does not take an existing contact away.
    await forward(mail("d@four.example"), "d@four.example", ALIAS, { spf: "FAIL" });
    expect(await known("d@four.example")).toBe(true);
  });

  test("the unsubscribe link opens on APP_ORIGIN, not on the mail domain", async () => {
    const bulk = ["From: news@store.com", `To: ${ALIAS}`, "Subject: Sale", "List-Unsubscribe: <https://store.com/u>", "", "hello", ""].join("\r\n");
    const link = async (vars: object) => headersOf((await forward(bulk, undefined, undefined, undefined, vars))[0])
      .find((h) => h.name.toLowerCase() === "list-unsubscribe")?.value;
    expect(await link({ ACTION_SECRET: "x".repeat(32), APP_ORIGIN: "https://app.example.com/" })).toContain("<https://app.example.com/api/unsubscribe?a=1&s=");
  });

  test("a space before the colon does not smuggle a second copy of a header past the filters", async () => {
    const [sent] = await forward([
      "From: Alice <alice@store.com>", `To: ${ALIAS}`, "Subject: Hi", "From : ceo@bank.example",
      "Reply-To : ceo@bank.example", "Reply-To\t: ceo@bank.example", "DKIM-Signature : v=1; d=bank.example",
      "Disposition-Notification-To : ceo@bank.example", "", "hello", "",
    ].join("\r\n"));
    const headers = headersOf(sent).map((h) => ({ name: h.name.toLowerCase(), value: h.value }));
    for (const name of ["from", "reply-to"]) expect(headers.filter((h) => h.name === name)).toHaveLength(1);
    expect(headers.filter((h) => ["from", "reply-to"].includes(h.name)).map((h) => h.value).join()).not.toContain("bank.example");
    expect(headers.map((h) => h.name)).not.toContain("dkim-signature");
    expect(headers.map((h) => h.name)).not.toContain("disposition-notification-to");
    expect(atob(sent.rawBase64)).not.toMatch(/^[\w-]+[ \t]+:/m);
  });

  test("malformed headers do not make a message undeliverable", async () => {
    for (const headers of [
      ["From: A\rB <a@x.com>", "To: undisclosed-recipients:;", "Subject: x\ry"],
      ["From: A <a@x.com>", "To: not an address", "Bad Name: 1", "no colon here", " folded onto nothing", "Subject: x"],
      ["Subject: x"],
      ["From: A <a@x.com>", `To: ${ALIAS}`],
      ["From: A <a@x.com>", "Subject:"],
    ]) {
      const [sent] = await forward(`${headers.join("\r\n")}\r\n\r\nhello\r\n`);
      const raw = atob(sent.rawBase64);
      expect(raw).toContain("hello");
      expect(raw).not.toContain("undefined");
      expect(raw).not.toContain("folded onto nothing");
      expect(raw.split(/\r?\n\r?\n/)[0]).not.toMatch(/\r(?!\n)|^Bad Name/im);
    }
  });

  test("headers around a broken line are still read as headers", async () => {
    for (const lines of [
      ["From : A <a@x.com>", "no colon here", "Subject : Your order"],
      ["not a header", "From: A <a@x.com>", "Subject: Your order"],
    ]) {
      const [sent] = await forward(`${lines.join("\r\n")}\r\n\r\nhello\r\n`);
      const headers = headersOf(sent);
      expect(decodeWords(headers.find((h) => h.name === "Subject")!.value)).toBe("Your order");
      expect(decodeWords(headers.find((h) => h.name === "From")!.value)).toContain("A (alice at store.com)");
      expect(atob(sent.rawBase64)).not.toMatch(/no colon here|not a header/);
    }
  });

  test("a non-ASCII envelope sender is forwarded", async () => {
    expect(await forward("Subject: x\r\n\r\nhello\r\n", "日本@store.example")).toHaveLength(1);
  });

  test("sender names outside ASCII reach the reader intact", async () => {
    const b64 = (v: string) => btoa(String.fromCharCode(...utf8(v)));
    for (const [from, name] of [
      ["Grüße Müller <a@x.com>", "Grüße Müller"], [`=?utf-8?B?${b64("Grüße 你好")}?= <a@x.com>`, "Grüße 你好"],
      ["=?iso-8859-1?Q?J=F6rg?= <a@x.com>", "Jörg"], ["Zoë \u202egpj <a@x.com>", "Zoë gpj"],
    ] as const) {
      const [sent] = await forward(utf8(`From: ${from}\r\nTo: ${ALIAS}\r\nSubject: Hi\r\n\r\nhello\r\n`) as Uint8Array<ArrayBuffer>);
      const header = headersOf(sent).find((h) => h.name === "From")!.value;
      for (const value of [header, sent.from]) {
        expect(value).toMatch(/^[\x20-\x7e]+$/);
        expect(value).not.toMatch(/"[^"]*=\?/); // encoded words are not decoded inside quotes
        expect(decodeWords(value)).toBe(`${name} (alice at store.com) <${ALIAS}>`);
      }
    }
    const [long] = await forward(utf8(`From: ${"你".repeat(200)} <a@x.com>\r\n\r\nhello\r\n`) as Uint8Array<ArrayBuffer>);
    expect(long.from.length).toBeLessThanOrEqual(320);
    expect(long.from).toContain(`<${ALIAS}>`);
  });

  test("a message that comes back to the same alias is dropped, through any number of aliases", async () => {
    await q.autoCreateAlias(DB(), 1, "bank", "bank@cuttlepost.com");
    const first = await forward(`From: a@x.com\r\nTo: ${ALIAS}\r\nSubject: Hi\r\n\r\nhello\r\n`);
    const second = await forward(atob(first[0].rawBase64), ALIAS, "bank@cuttlepost.com");
    expect(second).toHaveLength(1);
    expect(headersOf(second[0]).filter((h) => h.name.toLowerCase() === "x-cuttlepost-forwarded-to").map((h) => h.value))
      .toEqual([`${ALIAS}, bank@cuttlepost.com`]);
    expect(await forward(atob(second[0].rawBase64), "bank@cuttlepost.com", ALIAS)).toHaveLength(0);
    expect(await lastEvent()).toMatchObject({ type: "reject", detail: "loop" });
    expect((await DB().prepare("SELECT COUNT(*) n FROM mail_quota_reservations WHERE state='reserved'").first<{ n: number }>())?.n).toBe(0);
  });

  test("loop headers from before the rename still count, and are not passed on", async () => {
    const old = (hop: string) => `From: a@x.com\r\nTo: ${ALIAS}\r\nX-HideMyEmail-Forwarded-To: ${hop}\r\nX-HideMyEmail-Virus: forged\r\nSubject: Hi\r\n\r\nhello\r\n`;
    const [sent] = await forward(old("bank@cuttlepost.com"));
    const headers = headersOf(sent);
    expect(headers.find((h) => h.name === "X-Cuttlepost-Forwarded-To")?.value).toBe(`bank@cuttlepost.com, ${ALIAS}`);
    expect(headers.filter((h) => /^x-hidemyemail-/i.test(h.name))).toEqual([]);
    expect(await forward(old(ALIAS))).toHaveLength(0);
  });

  test("SES error text is stored without the destination address", async () => {
    await handleInbound(mkMessage("From: a@x.com\r\nSubject: x\r\n\r\nhello\r\n"), { ...env, SES_ACCESS_KEY_ID: "A", SES_SECRET_ACCESS_KEY: "s", SES_REGION: "us-east-1",
      __sesSend: async () => { throw new Error('SES 400: {"message":"Email address is not verified: <real@me.com>, REAL+x@me.com"}'); } } as any);
    const ev = await lastEvent();
    expect(ev?.type).toBe("error");
    expect(ev?.detail).toContain("SES 400");
    expect(ev?.detail?.toLowerCase()).not.toContain("me.com");
  });
});

test("a message the MIME parser refuses is recorded once instead of being retried forever", async () => {
  await DB().prepare("UPDATE users SET inline_actions_pref='on' WHERE id=1").run();
  const sent = await forward(`From: a@x.com\r\nX: ${"a".repeat(2_200_000)}\r\n\r\nhi`);
  expect(sent).toHaveLength(0);
  expect(await lastEvent()).toMatchObject({ type: "reject", detail: "unparseable" });
  expect((await DB().prepare("SELECT COUNT(*) n FROM mail_quota_reservations").first<{ n: number }>())?.n).toBe(0);
});

test("the rebuilt message does not inherit part headers or unsafe attachment names", async () => {
  await DB().prepare("UPDATE users SET inline_actions_pref='on' WHERE id=1").run();
  const name = btoa('a"\r\nX-Injected: 1\r\n.pdf');
  const [sent] = await forward(["From: a@x.com", `To: ${ALIAS}`, "Subject: x", `Content-Type: application/pdf; name="=?utf-8?B?${name}?="`,
    `Content-Disposition: attachment; filename="=?utf-8?B?${name}?="`, "Content-Transfer-Encoding: base64", "", "AAEC", ""].join("\r\n"));
  const raw = atob(sent.rawBase64);
  expect(raw.split(/\r?\n\r?\n/)[0]).not.toMatch(/^content-disposition/im);
  expect(raw).not.toMatch(/^X-Injected/m);
  expect(raw).toContain("AAEC");
});

test("headers that are not rewritten are forwarded byte for byte", async () => {
  await DB().prepare("UPDATE users SET inline_actions_pref='off' WHERE id=1").run();
  const kept = [
    "Subject: Grüße 你好", "X-Folded: one;\r\n\t two=\"zwei\";\r\n   three", "To: Jörg <shop@cuttlepost.com>",
  ].map((h) => utf8(h));
  const legacy = Uint8Array.from("X-Latin1: caf\xe9 \x80", (ch) => ch.charCodeAt(0));
  const raw = [...[utf8("From: a@x.com"), ...kept, legacy].flatMap((h) => [...h, 13, 10]), 13, 10, ...utf8("hello\r\n")];
  const [sent] = await forward(new Uint8Array(raw));
  const out = atob(sent.rawBase64);
  for (const header of [...kept, legacy]) expect(out).toContain(`${String.fromCharCode(...header)}\r\n`);
  const event = await DB().prepare("SELECT subject FROM events WHERE type='forward'").first<{ subject: string }>();
  expect(event?.subject).toBe("Grüße 你好");
});

test("over-quota notices go to the user's default destination, not to the word 'global'", async () => {
  const key = env.DESTINATION_ENCRYPTION_KEY as string;
  await DB().prepare("DELETE FROM rate_limits").run();
  await DB().prepare("DELETE FROM destinations").run();
  await DB().prepare("UPDATE domains SET default_destination=?").bind(await encryptDestination("global", key)).run();
  await DB().prepare("UPDATE aliases SET source='auto_over_quota', created_at=1").run();
  const stored = await encryptDestination("me@home.example", key);
  const addDefault = (verified: number | null, suppressed: number | null) => DB().prepare(
    "INSERT OR REPLACE INTO destinations (id, user_id, email, email_hash, token, verified_at, suppressed_at, is_default, created_at) VALUES (900,1,?,?,'t-notice',?,?,1,1)")
    .bind(stored, "h-notice", verified, suppressed).run();
  const raw = "From: a@x.com\r\nSubject: x\r\n\r\nhello\r\n";

  await addDefault(null, null);
  expect(await forward(raw)).toEqual([]);
  await addDefault(1, 1);
  expect(await forward(raw)).toEqual([]);
  await addDefault(1, null);
  expect((await forward(raw)).map((m) => m.to)).toEqual(["me@home.example"]);
  expect(await forward(raw)).toEqual([]); // cooldown

  await DB().prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('max_total_aliases','0',1), ('alias_quota_buffer_enabled','false',1), ('catch_all_auto_create','true',1)").run();
  expect((await forward(raw, undefined, "new@cuttlepost.com")).map((m) => m.to)).toEqual(["me@home.example"]);
  await DB().prepare("DELETE FROM destinations").run();
});

describe("matching untrusted text stays fast", () => {
  const elapsed = (run: () => unknown) => { const start = Date.now(); run(); return Date.now() - start; };

  test("display names", () => {
    expect(elapsed(() => extractDisplayName(`a${" ".repeat(500_000)}`))).toBeLessThan(500);
    expect(elapsed(() => extractDisplayName(`${" ".repeat(500_000)}`))).toBeLessThan(500);
    for (const [from, name] of [["Alice <a@x>", "Alice"], ['"Al, ice" <a@x>', "Al, ice"], ["a@x", ""], ['"a" b <c@x>', ""], ["<a@x>", ""], ['" x " <a@x>', "x"]] as const) {
      expect(extractDisplayName(from)).toBe(name);
    }
    expect(sanitizeDisplay('a\\"\r\nb')).toBe("ab");
  });

  test("body tag insertion", () => {
    expect(elapsed(() => insertAfterBodyTag("<body".repeat(200_000), "X"))).toBeLessThan(500);
    expect(insertAfterBodyTag('<html><BODY class="a">hi', "X")).toBe('<html><BODY class="a">\nX\nhi');
    expect(insertAfterBodyTag("hi", "X")).toBe("X\nhi");
  });
});
