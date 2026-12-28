import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createApp } from "../src/api/app";
import { signFreshAuth, signSession } from "../src/lib/auth/auth";
import { fromBase64, toBase64, utf8 } from "../src/lib/bytes";
import { classifySendError, prepareRawMessage, sendViaCloudflare } from "../src/lib/mail/cloudflare-mail";
import { getMailOutbound } from "../src/lib/mail/mail";
import { MailPermanentError, MailTransientError } from "../src/lib/mail/mail-errors";
import { SesPermanentError, SesTransientError } from "../src/lib/aws/ses";
import * as q from "../src/db/queries";
import { fakeEmailBinding, resetDb, useMailProvider } from "./helpers";

const DB = () => env.DB as D1Database;
const SES = { SES_ACCESS_KEY_ID: "AKIA", SES_SECRET_ACCESS_KEY: "s", SES_REGION: "us-east-1" };

beforeEach(async () => {
  await resetDb(DB());
  await DB().prepare("DELETE FROM settings WHERE key='mail_outbound_provider'").run();
});

function head(headers: string[], body = "hi\r\n"): string {
  const prepared = prepareRawMessage(utf8([...headers, "", body].join("\r\n")), "alias.dev");
  expect(new TextDecoder().decode(prepared.body)).toBe(body);
  return new TextDecoder().decode(prepared.head);
}
const BASE = ["From: \"A\" <shop@alias.dev>", "To: shop@alias.dev", "Subject: Hi", "Message-ID: <1@store.com>"];

describe("provider selection", () => {
  test("SES is the default even when an EMAIL binding exists", async () => {
    const binding = fakeEmailBinding();
    const sent: any[] = [];
    const mail = await getMailOutbound({ ...env, ...SES, EMAIL: binding, __sesSend: async (c: any, m: any) => { sent.push([c, m]); return "ses-id"; } } as any);
    expect(mail).toMatchObject({ provider: "ses", configured: true });
    expect(await mail.send({ from: "a@alias.dev", to: "real@me.com", raw: utf8("x") })).toBe("ses-id");
    expect(sent).toEqual([[{ accessKeyId: "AKIA", secretAccessKey: "s", region: "us-east-1" }, { from: "a@alias.dev", to: "real@me.com", rawBase64: btoa("x") }]]);
    expect(binding.sent).toHaveLength(0);
  });

  test("SES without credentials is not configured", async () => {
    expect((await getMailOutbound({ ...env } as any)).configured).toBe(false);
  });

  test("cloudflare without a binding is unconfigured, and a send stays retryable", async () => {
    await useMailProvider(DB(), "cloudflare");
    const mail = await getMailOutbound({ ...env, ...SES } as any);
    expect(mail).toMatchObject({ provider: "cloudflare", configured: false });
    await expect(mail.send({ from: "a@alias.dev", to: "b@me.com", raw: utf8("x") })).rejects.toBeInstanceOf(MailTransientError);
  });

  test("SES errors are provider-neutral mail errors", () => {
    expect(new SesTransientError("x")).toBeInstanceOf(MailTransientError);
    expect(new SesPermanentError("x")).toBeInstanceOf(MailPermanentError);
  });
});

describe("mail_outbound_provider setting", () => {
  const patch = async (value: string, extra: object = {}) => {
    const cookie = `__Host-session=${await signSession("s", 1, 3600)}; __Host-fresh-auth=${await signFreshAuth("s", 1, 300)}`;
    return createApp().request("/api/admin/settings", {
      method: "PATCH", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ mail_outbound_provider: value }),
    }, { ...env, SESSION_SECRET: "s", ...extra } as any);
  };
  test("accepts ses, refuses unknown values, and needs the binding for cloudflare", async () => {
    expect((await patch("ses")).status).toBe(200);
    expect((await patch("smtp")).status).toBe(400);
    const refused = await patch("cloudflare");
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as any).error).toContain("EMAIL");
    expect((await patch("cloudflare", { EMAIL: fakeEmailBinding() })).status).toBe(200);
  });
});

describe("Cloudflare header filter", () => {
  test("drops headers Cloudflare would reject the whole message for", () => {
    const out = head([
      ...BASE, "Received: from x by y", "Bcc: secret@x.com", "DKIM-Signature: v=1", "Delivered-To: me", "List-Owner: <mailto:o@x.com>",
      "X-Mailer: Foo", "X-Bad.Name: 1", "In-Reply-To: <0@store.com>", "X-HideMyEmail-Forwarded-To: shop@alias.dev",
    ]);
    expect(out).toBe([...BASE, "X-Mailer: Foo", "In-Reply-To: <0@store.com>", "X-HideMyEmail-Forwarded-To: shop@alias.dev", "", ""].join("\r\n"));
  });

  test("keeps only one of each header and adds a missing Message-ID", () => {
    const out = head([BASE[0]!, BASE[1]!, "Subject: one", "Subject: two", "X-A: 1", "x-a: 2"]);
    expect(out.match(/^subject:/gim)).toHaveLength(1);
    expect(out.match(/^x-a:/gim)).toHaveLength(1);
    expect(out).toMatch(/^Message-ID: <[0-9a-f-]+@alias\.dev>\r$/m);
  });

  test("List-Unsubscribe keeps https and mailto; one-click needs https", () => {
    const both = head([...BASE, "List-Unsubscribe: <http://x.com/u>, <https://x.com/u>, <mailto:u@x.com>", "List-Unsubscribe-Post: List-Unsubscribe=One-Click"]);
    expect(both).toContain("List-Unsubscribe: <https://x.com/u>, <mailto:u@x.com>\r\n");
    expect(both).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
    const mailtoOnly = head([...BASE, "List-Unsubscribe: <http://x.com/u>, <mailto:u@x.com>", "List-Unsubscribe-Post: List-Unsubscribe=One-Click"]);
    expect(mailtoOnly).toContain("List-Unsubscribe: <mailto:u@x.com>\r\n");
    expect(mailtoOnly).not.toContain("List-Unsubscribe-Post");
    expect(head([...BASE, "List-Unsubscribe: <http://x.com/u>"])).not.toContain("List-Unsubscribe");
  });

  test("enumerated values are normalised or dropped", () => {
    const out = head([...BASE, "Importance: High", "Precedence: first-class", "Priority: 1"]);
    expect(out).toContain("Importance: high");
    expect(out).not.toMatch(/Precedence|Priority/);
  });

  test("long References keep the first and newest ids within the value limit", () => {
    const ids = Array.from({ length: 80 }, (_, i) => `<message-${i}-abcdefghijklmnopqrstuvwxyz@store.com>`);
    const out = head([...BASE, `References: ${ids.join(" ")}`]);
    const value = out.slice(out.indexOf("References: ") + 12, out.lastIndexOf("\r\n\r\n")).replace(/\r\n /g, " ");
    expect(value.length).toBeLessThanOrEqual(2048);
    expect(value.startsWith(ids[0]!)).toBe(true);
    expect(value.endsWith(ids[79]!)).toBe(true);
    for (const line of out.split("\r\n")) expect(line.length).toBeLessThan(998);
  });

  test("sender X-headers cannot crowd out threading or our own headers", () => {
    const junk = Array.from({ length: 30 }, (_, i) => `X-Junk-${i}: ${"j".repeat(1500)}`);
    const out = head([...BASE, ...junk, "In-Reply-To: <0@store.com>", "X-Spam-Flag: YES"]);
    expect(out).toContain("X-Spam-Flag: YES");
    expect(out).toContain("In-Reply-To: <0@store.com>");
    expect(out.length).toBeLessThan(17 * 1024);
  });

  test("8-bit UTF-8 headers survive", () => {
    expect(head([BASE[0]!, BASE[1]!, "Subject: Grüße 你好", BASE[3]!])).toContain("Subject: Grüße 你好");
  });
});

describe("Cloudflare send", () => {
  test("uses bare envelope addresses and keeps binary body bytes", async () => {
    const binding = fakeEmailBinding();
    const body = new Uint8Array(70_000).map((_, i) => i % 256);
    const raw = new Uint8Array([...utf8([...BASE, "", ""].join("\r\n")), ...body]);
    expect(await sendViaCloudflare(binding, { from: "\"A <x@y.z>\" <shop@alias.dev>", to: "real@me.com", raw })).toBe("cf-1");
    expect(binding.sent[0]).toMatchObject({ from: "shop@alias.dev", to: "real@me.com" });
    expect(binding.sent[0]!.bytes.slice(-body.length)).toEqual(body);
  });

  test("Miniflare's send_email simulator accepts what we build", async () => {
    // The simulator enforces a Message-ID, a From header equal to the envelope
    // sender, and no Received header.
    const raw = utf8(["Received: from a by b", BASE[0], BASE[1], "Subject: Hi", "Content-Type: text/plain", "", "body\r\n"].join("\r\n"));
    const id = await sendViaCloudflare((env as any).SIMULATED_EMAIL, { from: "shop@alias.dev", to: "real@me.com", raw });
    expect(id).toContain("alias.dev");
  });

  test("a binding that never answers times out as transient", async () => {
    const hung = { send: () => new Promise(() => {}) } as unknown as SendEmail;
    await expect(sendViaCloudflare(hung, { from: "a@alias.dev", to: "b@me.com", raw: utf8("Subject: x\r\n\r\ny") }, { timeoutMs: 20 }))
      .rejects.toBeInstanceOf(MailTransientError);
  });

  test("only refusals of this message are permanent", () => {
    const err = (code?: string) => Object.assign(new Error("boom"), code ? { code } : {});
    for (const code of ["E_VALIDATION_ERROR", "E_RECIPIENT_SUPPRESSED", "E_RECIPIENT_NOT_ALLOWED", "E_RECIPIENT_PLAN_RESTRICTED", "E_CONTENT_TOO_LARGE", "E_HEADER_NOT_ALLOWED", "E_HEADERS_TOO_MANY"]) {
      expect(classifySendError(err(code)), code).toBeInstanceOf(MailPermanentError);
    }
    for (const code of ["E_RATE_LIMIT_EXCEEDED", "E_DAILY_LIMIT_EXCEEDED", "E_INTERNAL_SERVER_ERROR", "E_SENDER_NOT_VERIFIED", "E_SENDER_DOMAIN_NOT_AVAILABLE", "E_SENDER_DOMAIN_NOT_CONFIGURED", "E_EMAIL_SENDING_NOT_READY", "E_ACCOUNT_SUSPENDED", "E_DELIVERY_FAILED", "E_SOMETHING_NEW", undefined]) {
      expect(classifySendError(err(code)), String(code)).toBeInstanceOf(MailTransientError);
    }
  });

  test("provider error text never leaks an address", () => {
    const error = classifySendError(Object.assign(new Error("email to real@me.com not allowed"), { code: "E_RECIPIENT_NOT_ALLOWED" }));
    expect(error.message).toBe("Cloudflare Email E_RECIPIENT_NOT_ALLOWED: email to [address] not allowed");
  });
});

test("base64 messages from the system-mail builders are decoded for Cloudflare", async () => {
  await useMailProvider(DB(), "cloudflare");
  const binding = fakeEmailBinding();
  const raw = utf8(["From: n@alias.dev", "To: real@me.com", "Subject: S", "Message-ID: <1@alias.dev>", "", "body"].join("\r\n"));
  await (await getMailOutbound({ ...env, EMAIL: binding } as any)).send({ from: "HideMyEmail <n@alias.dev>", to: "real@me.com", rawBase64: toBase64(raw) });
  expect(new TextDecoder().decode(binding.sent[0]!.bytes)).toBe(new TextDecoder().decode(fromBase64(toBase64(raw))));
});

describe("API callers use the selected provider", () => {
  const setup = async () => {
    await useMailProvider(DB(), "cloudflare");
    await q.createDomain(DB(), "alias.dev", "real@me.com");
    await DB().prepare("INSERT INTO settings (key,value,updated_at) VALUES ('main_global_domain','alias.dev',1) ON CONFLICT(key) DO UPDATE SET value='alias.dev'").run();
    const binding = fakeEmailBinding();
    const sesCalls: any[] = [];
    const e = { ...env, ...SES, SESSION_SECRET: "s", EMAIL: binding, __sesSend: async (...a: any[]) => { sesCalls.push(a); return "x"; } } as any;
    const cookie = `__Host-session=${await signSession("s", 1, 3600)}`;
    const request = (path: string, body: object) =>
      createApp().request(path, { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body) }, e);
    return { binding, sesCalls, request };
  };

  test.each(["recovery", "mfa", "notification", "demo_forward", "demo_oq"])("admin test mail: %s", async (type) => {
    const { binding, sesCalls, request } = await setup();
    const res = await request("/api/admin/test-email", { type, to: "op@me.com" });
    expect(res.status).toBe(200);
    expect(binding.sent).toHaveLength(1);
    expect(binding.sent[0]!.to).toBe("op@me.com");
    expect(sesCalls).toHaveLength(0);
  });

  test("destination verification mail", async () => {
    const { binding, sesCalls, request } = await setup();
    const email = `new-${crypto.randomUUID()}@me.com`;
    expect((await request("/api/destinations", { email })).status).toBe(200);
    await expect.poll(() => binding.sent.length).toBe(1);
    expect(binding.sent[0]!.to).toBe(email);
    expect(sesCalls).toHaveLength(0);
    await DB().prepare("DELETE FROM destinations").run();
  });
});

describe("domain DNS check", () => {
  afterEach(() => vi.unstubAllGlobals());

  test.each([
    ["Cloudflare MX, SES outbound", "ses", "route1.mx.cloudflare.net.", "v=spf1 include:amazonses.com ~all", { mx: true, spf: true }],
    ["Cloudflare for both", "cloudflare", "route3.mx.cloudflare.net.", "v=spf1 include:_spf.mx.cloudflare.net ~all", { mx: true, spf: true }],
    ["Cloudflare outbound without its SPF", "cloudflare", "inbound-smtp.us-east-1.amazonaws.com.", "v=spf1 include:amazonses.com ~all", { mx: true, spf: false }],
    ["look-alike MX", "ses", "mx.cloudflare.net.evil.com.", "v=spf1 -all", { mx: false, spf: false }],
  ])("%s", async (_name, provider, mx, spf, expected) => {
    await useMailProvider(DB(), provider);
    const id = await q.createDomain(DB(), "alias.dev", "real@me.com");
    await DB().prepare("UPDATE domains SET is_global=1, verification_token='tok' WHERE id=?").bind(id).run();
    vi.stubGlobal("fetch", async (url: string) => Response.json({
      Status: 0, Answer: url.endsWith("type=MX") ? [{ type: 15, data: `10 ${mx}` }] : [{ type: 16, data: `"${spf}"` }],
    }));
    const cookie = `__Host-session=${await signSession("s", 1, 3600)}`;
    const res = await createApp().request(`/api/admin/domains/${id}/verify`, { method: "POST", headers: { cookie } }, { ...env, SESSION_SECRET: "s", SES_REGION: "us-east-1", S3_INBOUND_BUCKET: "inbound" } as any);
    expect(((await res.json()) as any).results).toMatchObject(expected);
  });
});

test("no module bypasses the outbound abstraction", async () => {
  const sources = (import.meta as any).glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const offenders = Object.entries(sources)
    .filter(([path]) => !/\/lib\/(mail\/mail|aws\/ses)\.ts$/.test(path))
    .filter(([, source]) => /\bsendRaw\b|__sesSend|\.EMAIL\.send|\bSMTP_TRANSPORT[!?]*\.fetch/.test(source))
    .map(([path]) => path);
  expect(Object.keys(sources).length).toBeGreaterThan(20);
  expect(offenders).toEqual([]);
});
