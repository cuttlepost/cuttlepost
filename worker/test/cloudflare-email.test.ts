import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import worker from "../src/index";
import * as q from "../src/db/queries";
import { cloudflareReplyAuth } from "../src/email/cloudflare-auth";
import { cloudflareDeliveryId } from "../src/email/cloudflare";
import { utf8 } from "../src/lib/bytes";
import { encryptDestination, hashDestination } from "../src/lib/crypto";
import { parseMime } from "../src/lib/mail/mime";
import { SesPermanentError, SesTransientError } from "../src/lib/aws/ses";
import { fakeEmailBinding, resetDb, useMailProvider } from "./helpers";

const DB = () => env.DB as D1Database;
const ALIAS = "shop@alias.dev";
const REVERSE = "shop+boss=store.com@alias.dev";
const GENUINE = "Authentication-Results: mx.cloudflare.net; dkim=pass header.d=me.com; dmarc=pass header.from=me.com policy.dmarc=reject; spf=pass smtp.mailfrom=real@me.com";
const mail = (headers: string[], body = "hello\r\n") => [...headers, "", body].join("\r\n");
const INBOUND = mail(["From: Alice <alice@store.com>", `To: ${ALIAS}`, "Subject: Order", "Message-ID: <m1@store.com>", "Content-Type: text/plain"]);
const reply = (headers: string[], from = "From: Me <real@me.com>") =>
  mail([...headers, from, `To: ${REVERSE}`, "Subject: Re: Hi", "Message-ID: <r1@me.com>", "Content-Type: text/plain"]);

function message(raw: string, opts: { from?: string; to?: string; rawSize?: number } = {}) {
  const bytes = utf8(raw);
  return {
    from: opts.from ?? "alice@store.com", to: opts.to ?? ALIAS, headers: new Headers(),
    raw: new Response(bytes).body!, rawSize: opts.rawSize ?? bytes.length,
    setReject: vi.fn(), forward: vi.fn(), reply: vi.fn(),
  };
}

// SES outbound by default: Cloudflare inbound + SES outbound is a supported mix.
function sesEnv(fail?: () => unknown) {
  const sent: any[] = [];
  return { ...env, SES_ACCESS_KEY_ID: "AKIA", SES_SECRET_ACCESS_KEY: "s", SES_REGION: "us-east-1", sent,
    __sesSend: async (_c: any, m: any) => { const e = fail?.(); if (e) throw e; sent.push(m); return "id"; } } as any;
}
const deliver = (m: ReturnType<typeof message>, e: any) => worker.email(m as any, e, {} as any);
const events = async () => (await DB().prepare("SELECT type, detail FROM events ORDER BY id").all<{ type: string; detail: string | null }>()).results;

beforeEach(async () => {
  await resetDb(DB());
  await DB().prepare("DELETE FROM settings").run();
  await DB().prepare("DELETE FROM destinations").run();
  await DB().prepare("DELETE FROM sqlite_sequence WHERE name='aliases'").run();
  await q.createDomain(DB(), "alias.dev", "real@me.com");
});

async function priorContact() {
  const domain = await DB().prepare("SELECT id FROM domains").first<{ id: number }>();
  const alias = await q.autoCreateAlias(DB(), domain!.id, "shop", ALIAS);
  await q.recordContact(DB(), alias!.id, "boss@store.com", Date.now());
}

describe("inbound", () => {
  test("forwards through SES when only inbound moved to Cloudflare", async () => {
    const e = sesEnv();
    const m = message(INBOUND);
    await deliver(m, e);
    expect(e.sent).toHaveLength(1);
    expect(e.sent[0].to).toBe("real@me.com");
    expect(atob(e.sent[0].rawBase64)).toContain("Reply-To: shop+alice=store.com@alias.dev");
    expect(m.setReject).not.toHaveBeenCalled();
    expect(m.forward).not.toHaveBeenCalled();
  });

  test("forwards end to end with no AWS configuration", async () => {
    await useMailProvider(DB(), "cloudflare");
    const EMAIL = fakeEmailBinding();
    await deliver(message(`Received: from x\r\nDKIM-Signature: v=1\r\nList-Owner: <mailto:o@store.com>\r\n${INBOUND}`), { ...env, EMAIL });
    expect(EMAIL.sent).toHaveLength(1);
    expect(EMAIL.sent[0]).toMatchObject({ from: ALIAS, to: "real@me.com" });
    const out = new TextDecoder().decode(EMAIL.sent[0]!.bytes);
    expect(out).not.toMatch(/^(Received|DKIM-Signature|List-Owner):/m);
    expect(out).toContain("Reply-To: shop+alice=store.com@alias.dev");
    expect(out.endsWith("\r\n\r\nhello\r\n")).toBe(true);
    expect((await events()).map((e) => e.type)).toEqual(["forward"]);
  });

  test("claims no spam or virus verdict, whatever the message says", async () => {
    await DB().prepare("INSERT INTO settings (key,value,updated_at) VALUES ('spam_verdict_action','drop',1)").run();
    const e = sesEnv();
    await deliver(message(`X-SES-Spam-Verdict: FAIL\r\nX-SES-Virus-Verdict: FAIL\r\n${INBOUND}`), e);
    expect(e.sent).toHaveLength(1);
    expect(cloudflareReplyAuth(utf8(`${GENUINE}; spam=pass; virus=pass\r\n${reply([])}`))).toEqual({ dmarc: "PASS" });
  });

  test("a null envelope sender (bounce report) uses the header From", async () => {
    const e = sesEnv();
    await deliver(message(INBOUND, { from: "" }), e);
    expect(e.sent).toHaveLength(1);
  });

  test("no sender at all is refused", async () => {
    const m = message(mail(["Subject: x"]), { from: "" });
    await deliver(m, sesEnv());
    expect(m.setReject).toHaveBeenCalledOnce();
  });

  test("oversize mail is refused permanently, by declared or actual size", async () => {
    await DB().prepare("INSERT INTO settings (key,value,updated_at) VALUES ('max_inbound_bytes','1024',1)").run();
    const big = mail(["From: a@store.com", "Message-ID: <big@x>"], "x".repeat(2000));
    for (const m of [message(big), message(big, { rawSize: 10 })]) {
      const e = sesEnv();
      await deliver(m, e);
      expect(m.setReject).toHaveBeenCalledOnce();
      expect(e.sent).toHaveLength(0);
    }
  });

  test("policy drops are accepted silently, like the SES path", async () => {
    const e = sesEnv();
    await deliver(message(INBOUND), e);
    await DB().prepare("UPDATE aliases SET active=0").run();
    const disabled = message(INBOUND.replace("<m1@", "<m2@"));
    const unknownDomain = message(INBOUND, { to: "x@nowhere.dev" });
    await deliver(disabled, e);
    await deliver(unknownDomain, e);
    expect(disabled.setReject).not.toHaveBeenCalled();
    expect(unknownDomain.setReject).not.toHaveBeenCalled();
    expect(e.sent).toHaveLength(1);
  });
});

describe("retries and idempotency", () => {
  test("a replay with new transit headers is not forwarded twice", async () => {
    const e = sesEnv();
    await deliver(message(`Received: attempt 1\r\n${INBOUND}`), e);
    await deliver(message(`Received: attempt 2; later\r\n${INBOUND}`), e);
    expect(e.sent).toHaveLength(1);
  });

  test("a reused Message-ID on a different message is still forwarded", async () => {
    const e = sesEnv();
    await deliver(message(INBOUND), e);
    await deliver(message(INBOUND.replace("hello", "other")), e);
    await deliver(message(INBOUND.replace("Subject: Order", "Subject: Two")), e);
    expect(e.sent).toHaveLength(3);
  });

  test("the key is scoped to the recipient, hashed, and random without any identity", async () => {
    const m = parseMime(utf8(INBOUND));
    const a = await cloudflareDeliveryId(ALIAS, "alice@store.com", m);
    expect(a).toMatch(/^cfr:[0-9a-f]{64}$/);
    expect(await cloudflareDeliveryId("SHOP@alias.dev", "alice@store.com", m)).toBe(a);
    expect(await cloudflareDeliveryId("two@alias.dev", "alice@store.com", m)).not.toBe(a);
    const bare = parseMime(utf8(mail(["From: a@store.com"])));
    expect(await cloudflareDeliveryId(ALIAS, "a@store.com", bare)).not.toBe(await cloudflareDeliveryId(ALIAS, "a@store.com", bare));
  });

  test("transient failure throws (4xx), stays fenced, then a later retry delivers once", async () => {
    let down = true;
    const e = sesEnv(() => down ? new SesTransientError("SES 503") : null);
    const m = message(INBOUND);
    await expect(deliver(m, e)).rejects.toThrow("SES 503");
    expect(m.setReject).not.toHaveBeenCalled();
    down = false;
    // The provider may have accepted the first attempt: no immediate resend.
    await expect(deliver(message(INBOUND), e)).rejects.toThrow("Already processing");
    expect(e.sent).toHaveLength(0);
    await DB().batch([
      DB().prepare("UPDATE mail_deliveries SET lease_until=1"),
      DB().prepare("UPDATE mail_quota_reservations SET send_deadline=1"),
    ]);
    await deliver(message(INBOUND), e);
    await deliver(message(INBOUND), e);
    expect(e.sent).toHaveLength(1);
  });

  test("a send that was definitely refused frees its quota and claim for an immediate retry", async () => {
    let down = true;
    const e = sesEnv(() => down ? new SesTransientError("SES 503", true) : null);
    await expect(deliver(message(INBOUND), e)).rejects.toThrow("SES 503");
    expect((await DB().prepare("SELECT COUNT(*) n FROM mail_quota_reservations").first<{ n: number }>())!.n).toBe(0);
    down = false;
    await deliver(message(INBOUND), e);
    expect(e.sent).toHaveLength(1);
  });

  test("permanent refusal bounces without details, frees quota, and is not remembered as delivered", async () => {
    let refuse = true;
    const e = sesEnv(() => refuse ? new SesPermanentError("SES 400: real@me.com") : null);
    const m = message(INBOUND);
    await deliver(m, e);
    expect(m.setReject).toHaveBeenCalledExactlyOnceWith("Message could not be delivered");
    expect((await DB().prepare("SELECT COUNT(*) n FROM mail_quota_reservations").first<{ n: number }>())!.n).toBe(0);
    refuse = false;
    await deliver(message(INBOUND), e);
    expect(e.sent).toHaveLength(1);
  });

  test("an unexplained failure is retried, never bounced or swallowed", async () => {
    const m = message(INBOUND);
    await expect(deliver(m, sesEnv(() => new Error("D1 hiccup")))).rejects.toThrow("Processing failed");
    expect(m.setReject).not.toHaveBeenCalled();
  });

  test("Cloudflare codes map to the right SMTP outcome, also on the rebuilt-MIME path", async () => {
    await useMailProvider(DB(), "cloudflare");
    await DB().prepare("INSERT INTO settings (key,value,updated_at) VALUES ('inline_actions_default_enabled','true',1)").run();
    const withCode = (code: string) => ({ ...env, EMAIL: fakeEmailBinding(() => Object.assign(new Error("x"), { code })) }) as any;
    await expect(deliver(message(INBOUND), withCode("E_DAILY_LIMIT_EXCEEDED"))).rejects.toThrow("E_DAILY_LIMIT_EXCEEDED");
    const m = message(INBOUND.replace("<m1@", "<m2@"));
    await deliver(m, withCode("E_RECIPIENT_SUPPRESSED"));
    expect(m.setReject).toHaveBeenCalledOnce();
  });

  test("a missing EMAIL binding defers mail instead of losing it", async () => {
    await useMailProvider(DB(), "cloudflare");
    await expect(deliver(message(INBOUND), { ...env })).rejects.toThrow("binding is not configured");
  });
});

describe("reply authentication", () => {
  const verdict = (headers: string[], from?: string) => cloudflareReplyAuth(utf8(reply(headers, from)));

  test("Cloudflare's own DMARC pass is honoured, in full and minimal form", () => {
    expect(verdict(["Received: from mx", GENUINE])).toEqual({ dmarc: "PASS" });
    expect(verdict(["Authentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass"])).toEqual({ dmarc: "PASS" });
    expect(verdict(["Authentication-Results: mx.cloudflare.net;\r\n\tdmarc=pass (p=none; dis=none) header.from=me.com;\r\n\tspf=pass (mx.cloudflare.net: domain) smtp.mailfrom=me.com"])).toEqual({ dmarc: "PASS" });
  });

  test("a DMARC failure is reported and SPF is never claimed", () => {
    expect(verdict(["Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=me.com; dmarc=fail"])).toEqual({ dmarc: "FAIL" });
    expect(verdict(["Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=me.com; dmarc=none"])).toEqual({ dmarc: "NONE" });
    expect(verdict(["Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=me.com"])).toEqual({});
  });

  const FORGED = GENUINE;
  test.each<[string, string[], string?]>([
    ["no header at all", []],
    ["only a foreign authserv-id", ["Authentication-Results: mx.google.com; dmarc=pass header.from=me.com"]],
    ["look-alike authserv-id", ["Authentication-Results: mx.cloudflare.net.evil.com; dmarc=pass"]],
    ["quoted authserv-id", ["Authentication-Results: \"mx.cloudflare.net\"; dmarc=pass"]],
    ["authserv-id inside a comment", ["Authentication-Results: evil.com (mx.cloudflare.net); dmarc=pass"]],
    ["forged header below a foreign one", ["Authentication-Results: other.net; dmarc=none", FORGED]],
    ["forged header below Cloudflare's, which has no DMARC result", ["Authentication-Results: mx.cloudflare.net; spf=pass", FORGED]],
    ["forged header below Cloudflare's own failure", ["Authentication-Results: mx.cloudflare.net; dmarc=fail", FORGED]],
    ["result only in a comment", ["Authentication-Results: mx.cloudflare.net; spf=pass (; dmarc=pass )"]],
    ["result only in a quoted value", ["Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=\"x; dmarc=pass\""]],
    ["unterminated comment", ["Authentication-Results: mx.cloudflare.net; dmarc=pass (oops"]],
    ["unterminated quote", ["Authentication-Results: mx.cloudflare.net; dmarc=pass reason=\"oops"]],
    ["two DMARC results", ["Authentication-Results: mx.cloudflare.net; dmarc=fail; dmarc=pass"]],
    ["DMARC as a property of another method", ["Authentication-Results: mx.cloudflare.net; spf=fail dmarc=pass"]],
    ["DMARC evaluated for another domain", ["Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=evil.com"]],
    ["similar header name", ["X-Authentication-Results: mx.cloudflare.net; dmarc=pass", "ARC-Authentication-Results: i=1; mx.cloudflare.net; dmarc=pass"]],
    ["two From headers", [GENUINE, "From: attacker@evil.com"]],
    ["two addresses in From", [GENUINE], "From: attacker@me.com, real@me.com"],
    ["nested comment in From", [GENUINE], "From: (a (b) <x@me.com>) real@me.com"],
    ["bare CR in a header", [GENUINE, "X-A: 1\rFrom: attacker@evil.com"]],
  ])("no DMARC pass from: %s", (_name, headers, from) => {
    expect(verdict(headers, from).dmarc).not.toBe("PASS");
  });

  test("a genuine owner reply to a known contact is relayed", async () => {
    await priorContact();
    await useMailProvider(DB(), "cloudflare");
    const EMAIL = fakeEmailBinding();
    await deliver(message(reply([GENUINE]), { from: "real@me.com", to: REVERSE }), { ...env, EMAIL });
    expect(EMAIL.sent).toHaveLength(1);
    expect(EMAIL.sent[0]).toMatchObject({ from: ALIAS, to: "boss@store.com" });
    const out = new TextDecoder().decode(EMAIL.sent[0]!.bytes);
    expect(out).not.toContain("real@me.com");
    expect(out).not.toMatch(/Authentication-Results/i);
  });

  test.each<[string, string[]]>([
    ["no evidence", []],
    ["a forged header under Cloudflare's failure", ["Authentication-Results: mx.cloudflare.net; dmarc=fail", GENUINE]],
    ["SPF alone, even with the owner as envelope sender", ["Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=real@me.com; dmarc=none"]],
    ["an attacker's verdict under a foreign header", ["Authentication-Results: evil.com; dmarc=pass", GENUINE]],
  ])("a spoofed owner reply is refused: %s", async (_name, headers) => {
    await priorContact();
    const e = sesEnv();
    await deliver(message(reply(headers), { from: "real@me.com", to: REVERSE }), e);
    expect(e.sent).toHaveLength(0);
    expect(await events()).toEqual([{ type: "reject", detail: "auth" }]);
  });

  test("an authenticated stranger, and an owner without first contact, are refused", async () => {
    await priorContact();
    const e = sesEnv();
    const stranger = "Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=evil.com";
    await deliver(message(reply([stranger], "From: \"real@me.com\" <x@evil.com>"), { from: "real@me.com", to: REVERSE }), e);
    await deliver(message(reply([GENUINE]), { from: "real@me.com", to: "shop+new=stranger.com@alias.dev" }), e);
    expect(e.sent).toHaveLength(0);
    expect((await events()).map((x) => x.detail)).toEqual(["auth", "no_prior_contact"]);
  });
});

describe("bounce and complaint events", () => {
  const event = (type: string, recipient: string, extra: object = {}, eventId = crypto.randomUUID()) => ({
    type: `cf.email.sending.message.${type}`, source: { type: "email.sending", domain: "alias.dev" }, payload: { eventId, recipient, ...extra },
  });
  const run = async (bodies: any[]) => {
    const messages = bodies.map((body) => ({ body, ack: vi.fn(), retry: vi.fn() }));
    await worker.queue({ queue: "email-events", messages } as any, sesEnv(), {} as any);
    return messages;
  };
  const addDestination = async (email: string) => {
    const key = env.DESTINATION_ENCRYPTION_KEY;
    await DB().prepare("INSERT INTO destinations (user_id,email,email_hash,token,created_at,verified_at,is_default) VALUES (1,?,?,?,1,1,1)")
      .bind(await encryptDestination(email, key), await hashDestination(email, key), crypto.randomUUID()).run();
  };
  const suppression = () => DB().prepare("SELECT suppression_reason r, suppression_class c FROM destinations").first();

  test("hard bounce and complaint suppress the destination", async () => {
    await addDestination("real@me.com");
    const [m] = await run([event("bounced", "Real@me.com", { bounce: { type: "hard" } })]);
    expect(m!.ack).toHaveBeenCalledOnce();
    expect(await suppression()).toEqual({ r: "hard_bounce", c: "hard" });
    await DB().prepare("UPDATE destinations SET suppressed_at=NULL").run();
    await run([event("complained", "real@me.com", { complaint: { type: "abuse" } })]);
    expect(await suppression()).toEqual({ r: "complaint", c: "hard" });
  });

  test("a complaint counts against the owner of the sending alias, not the recipient", async () => {
    await env.DB.prepare("INSERT INTO users (id, passphrase_hash, created_at) VALUES (77, 'x', 1)").run();
    await env.DB.prepare("INSERT INTO domains (id, domain, user_id, created_at) VALUES (77, 'sender.example', 77, 1)").run();
    await env.DB.prepare("INSERT INTO aliases (local_part, domain_id, full_address, user_id, source, created_at) VALUES ('shop', 77, 'shop@sender.example', 77, 'manual', 1)").run();
    await run([event("complained", "stranger@example.net", { sender: "shop@sender.example" })]);
    const rows = await env.DB.prepare("SELECT user_id, kind, n FROM user_mail_activity").all();
    expect(rows.results).toEqual([{ user_id: 77, kind: "complaint", n: 1 }]);
  });

  test("a soft bounce counts once per event id and does not suppress at once", async () => {
    await addDestination("real@me.com");
    const soft = event("bounced", "real@me.com", { bounce: { type: "soft" } });
    const messages = await run([soft, soft, soft, soft]);
    for (const m of messages) expect(m.ack).toHaveBeenCalledOnce();
    expect((await events()).map((e) => e.type)).toEqual(["soft_bounce"]);
    expect(await suppression()).toEqual({ r: null, c: null });
  });

  test("post-acceptance losses are recorded; noise and foreign events are ignored", async () => {
    const foreign = { ...event("bounced", "real@me.com"), source: { type: "r2" } };
    const messages = await run([event("rejected", "real@me.com"), event("delivered", "real@me.com"), foreign, null, {}]);
    for (const m of messages) expect(m.ack).toHaveBeenCalledOnce();
    expect(await events()).toEqual([{ type: "error", detail: "cloudflare:rejected" }]);
  });

  test("a processing failure is retried", async () => {
    await addDestination("real@me.com");
    const m = { body: event("bounced", "real@me.com", { bounce: { type: "hard" } }), ack: vi.fn(), retry: vi.fn() };
    await worker.queue({ messages: [m] } as any, { ...sesEnv(), __beforeFeedbackCommit: async () => { throw new Error("D1"); } }, {} as any);
    expect(m.retry).toHaveBeenCalledOnce();
    expect(m.ack).not.toHaveBeenCalled();
  });
});
