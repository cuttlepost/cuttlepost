import { env } from "cloudflare:test";
import PostalMime from "postal-mime";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { createApp } from "../src/api/app";
import { encryptDestination, hashDestination } from "../src/lib/crypto";
import { resetDb } from "./helpers";

const DB = () => env.DB as D1Database;
const KEY = () => (env as any).DESTINATION_ENCRYPTION_KEY as string;
const SITE = "https://www.site.example";
const INBOX = "operator@inbox.example";
const GOOD = { email: "Visitor@Example.com", message: "Hello <b>there</b>\nSecond line" };

let sent: any[];
let testEnv: any;

beforeEach(async () => {
  sent = [];
  testEnv = {
    ...env, SESSION_SECRET: "sek", SES_ACCESS_KEY_ID: "akid", SES_SECRET_ACCESS_KEY: "secret", SES_REGION: "us-east-1",
    MAIN_GLOBAL_DOMAIN: "alias.example",
    __sesSend: async (_c: any, m: any) => { sent.push(m); return "mid"; },
  };
  await resetDb(DB());
  await DB().prepare("DELETE FROM destinations").run();
  await DB().prepare("INSERT INTO destinations (user_id, email, email_hash, token, created_at, verified_at, is_default) VALUES (1, ?, ?, 'tok-contact', 1, 1, 1)")
    .bind(await encryptDestination(INBOX, KEY()), await hashDestination(INBOX, KEY())).run();
  await setContactUrl(`${SITE}/contact/`);
});

const setContactUrl = (url: string) =>
  DB().prepare("INSERT INTO settings (key, value) VALUES ('contact_url', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(url).run();

const post = (body: unknown, { ip = "203.0.113.1", origin = SITE, type = "application/json" } = {}) =>
  createApp().request("/api/contact", {
    method: "POST",
    headers: { "Content-Type": type, Origin: origin, "CF-Connecting-IP": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }, testEnv);

describe("contact form", () => {
  test("mails the operator and never returns their address", async () => {
    const res = await post(GOOD);
    const text = await res.text();
    expect([res.status, text]).toEqual([200, '{"ok":true}']);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(INBOX);
    const mail = await PostalMime.parse(Uint8Array.from(atob(sent[0].rawBase64), ch => ch.charCodeAt(0)));
    expect(mail.text).toContain("From: visitor@example.com (not verified)");
    expect(mail.text).toContain(GOOD.message);
    expect(mail.html).toContain("Hello &lt;b&gt;there&lt;/b&gt;<br>Second line");
    expect(mail.replyTo ?? []).toEqual([]);
  });

  test("is off until contact_url is set", async () => {
    await setContactUrl("");
    expect((await post(GOOD)).status).toBe(404);
    expect(sent).toHaveLength(0);
  });

  test("ignores any recipient in the request", async () => {
    expect((await post({ ...GOOD, to: "victim@example.net", subject: "x" })).status).toBe(200);
    expect(sent.map(m => m.to)).toEqual([INBOX]);
  });

  test("rejects bad input without sending", async () => {
    const cases: [unknown, number][] = [
      ["not json", 400], [null, 400], [{ ...GOOD, email: "nope" }, 400], [{ ...GOOD, email: "a@b.example\r\nBcc: c@d.example" }, 400],
      [{ ...GOOD, message: "short" }, 400], [{ ...GOOD, message: 5 }, 400],
      [{ ...GOOD, message: "x".repeat(5001) }, 413], [{ ...GOOD, message: "x".repeat(40_000) }, 413],
    ];
    for (const [body, status] of cases) expect((await post(body)).status, JSON.stringify(body)?.slice(0, 60)).toBe(status);
    expect((await post(JSON.stringify(GOOD), { type: "text/plain" })).status).toBe(415);
    expect(sent).toHaveLength(0);
  });

  test("drops messages that fill in the hidden field", async () => {
    expect((await post({ ...GOOD, website: "https://spam.example" })).status).toBe(200);
    expect(sent).toHaveLength(0);
  });

  test("limits each address and the whole form", async () => {
    for (let i = 0; i < 5; i++) expect((await post(GOOD)).status).toBe(200);
    expect((await post(GOOD)).status).toBe(429);
    for (let i = 0; i < 45; i++) expect((await post(GOOD, { ip: `198.51.100.${i}` })).status).toBe(200);
    expect((await post(GOOD, { ip: "192.0.2.9" })).status).toBe(429);
    expect(sent).toHaveLength(50);
  });

  test("a failed send does not use up the limit or leak the inbox", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const send = testEnv.__sesSend;
    testEnv.__sesSend = async () => { throw new Error(`rejected ${INBOX}`); };
    for (let i = 0; i < 6; i++) {
      const res = await post(GOOD);
      expect(res.status).toBe(502);
      expect(await res.text()).not.toContain(INBOX);
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain(INBOX);
    log.mockRestore();
    testEnv.__sesSend = send;
    expect((await post(GOOD)).status).toBe(200);
  });

  test("says it is unavailable when the operator has no verified inbox", async () => {
    await DB().prepare("UPDATE destinations SET verified_at = NULL").run();
    expect((await post(GOOD)).status).toBe(503);
  });

  test("only the configured site may call it from a browser", async () => {
    const preflight = (origin: string) => createApp().request("/api/contact", {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
    }, testEnv);
    const ok = await preflight(SITE);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
    expect(ok.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    expect((await preflight("https://evil.example")).headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect((await post(GOOD)).headers.get("Access-Control-Allow-Origin")).toBe(SITE);
  });
});
