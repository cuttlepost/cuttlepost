// Behaviour we rely on in third-party packages that parse or route untrusted
// input. These fail when an upgrade silently changes that behaviour.
import { env } from "cloudflare:test";
import { beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/api/app";
import { handleInbound } from "../src/email/inbound";
import { signSession } from "../src/lib/auth/auth";
import { utf8 } from "../src/lib/bytes";
import { encryptDestination } from "../src/lib/crypto";
import { resetDb } from "./helpers";

const DB = () => env.DB as D1Database;
const KEY = "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE=";

beforeEach(async () => {
  await resetDb(DB());
  await DB().prepare("INSERT INTO domains (domain, default_destination, active, created_at) VALUES (?,?,1,?)")
    .bind("hidemyemail.dev", await encryptDestination("real@me.com", KEY), Date.now()).run();
  await DB().prepare("UPDATE users SET inline_actions_pref = 'on' WHERE id = 1").run();
});

/** Forwards through the postal-mime + mimetext rebuild path. */
async function rebuild(raw: string): Promise<string> {
  const sent: any[] = [];
  const message = {
    from: "x@y.com", to: "shop@hidemyemail.dev", headers: new Headers(), raw: new Response(raw).body!,
    rawSize: utf8(raw).length, setReject: vi.fn(), forward: vi.fn(), reply: vi.fn(),
  } as unknown as ForwardableEmailMessage;
  await handleInbound(message, {
    ...env, SES_ACCESS_KEY_ID: "AKIA", SES_SECRET_ACCESS_KEY: "s", SES_REGION: "us-east-1",
    __sesSend: async (_c: any, m: any) => { sent.push(m); return "mid"; },
  } as any);
  expect(sent).toHaveLength(1);
  const decoded = atob(sent[0].rawBase64);
  expect(decoded).toContain("X-HideMyEmail-Actions: ");
  return decoded;
}

test("postal-mime: whitespace before the colon cannot smuggle a header past the rebuild filter", async () => {
  const decoded = await rebuild([
    "From: x@y.com", "To: shop@hidemyemail.dev", "Subject: Hi",
    "From : ceo@bank.example", "DKIM-Signature : v=1; d=bank.example",
    "Authentication-Results : mx.example; dkim=pass", "", "hello", "",
  ].join("\r\n"));
  const headers = decoded.slice(0, decoded.search(/\r?\n\r?\n/));
  expect(headers.match(/^from\s*:/gim)).toHaveLength(1);
  expect(headers).not.toMatch(/^dkim-signature\s*:/im);
  expect(headers).not.toMatch(/^authentication-results\s*:/im);
});

test("postal-mime: an encoded attachment filename cannot inject MIME part headers", async () => {
  const decoded = await rebuild([
    "From: x@y.com", "To: shop@hidemyemail.dev", "Subject: Hi", "MIME-Version: 1.0",
    "Content-Type: multipart/mixed; boundary=B", "",
    "--B", "Content-Type: text/plain", "", "hello",
    "--B", "Content-Type: application/pdf",
    'Content-Disposition: attachment; filename="=?utf-8?Q?a=0D=0AX-Injected:_1.pdf?="',
    "Content-Transfer-Encoding: base64", "", "AAECAw==", "--B--", "",
  ].join("\r\n"));
  expect(decoded).toContain("AAECAw==");
  expect(decoded).not.toMatch(/^X-Injected:/m);
});

test("hono: every admin route stays behind the session and admin guards", async () => {
  const app = createApp();
  const e = { ...env, SESSION_SECRET: "sek" } as any;
  await DB().prepare("INSERT OR IGNORE INTO users (id, passphrase_hash, created_at) VALUES (2, 'h2', 0)").run();
  const cookie = "__Host-session=" + (await signSession("sek", 2, 3600));
  const routes = app.routes.filter(r => r.method !== "ALL" && r.path.startsWith("/api/admin/"));
  expect(routes.length).toBeGreaterThan(5);
  for (const { method, path } of routes) {
    // Encoded line terminators once let paths slip past wildcard middleware.
    for (const suffix of ["", "%0A", "%E2%80%A8"]) {
      const target = path.replace(/:\w+/g, "2" + suffix);
      const init = { method, body: method === "GET" ? undefined : "{}" };
      const anonymous = await app.request(target, init, e);
      expect(anonymous.status, `${method} ${target} anonymous`).toBe(401);
      const member = await app.request(target, { ...init, headers: { cookie } }, e);
      expect(member.status, `${method} ${target} non-admin`).toBe(403);
    }
  }
});
