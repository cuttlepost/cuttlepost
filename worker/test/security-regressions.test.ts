import { env } from "cloudflare:test";
import { beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/api/app";
import { handleReply } from "../src/email/reply";
import * as q from "../src/db/queries";
import { generateApiToken, sha256Hex } from "../src/lib/auth/api-keys";
import { signFreshAuth, signSession } from "../src/lib/auth/auth";
import { encryptDestination, hashDestination } from "../src/lib/crypto";
import { utf8 } from "../src/lib/bytes";
import { getEnvWithOverride } from "../src/lib/settings";
import { resetDb } from "./helpers";

const DB = () => env.DB as D1Database;
const TENANT = 7;
const testEnv = { ...env, SESSION_SECRET: "sek" } as any;

async function request(path: string, method: string, body?: unknown, userId = TENANT, fresh = false) {
  const cookie = "__Host-session=" + (await signSession("sek", userId, 3600))
    + (fresh ? "; __Host-fresh-auth=" + (await signFreshAuth("sek", userId, 300)) : "");
  return createApp().request(path, { method, headers: { cookie, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }, testEnv);
}

beforeEach(async () => {
  await resetDb(DB());
  await DB().prepare("DELETE FROM destinations").run();
  await DB().prepare("DELETE FROM users WHERE id != 1").run();
  await DB().prepare("INSERT INTO users (id, passphrase_hash, created_at) VALUES (?,'h7',1)").bind(TENANT).run();
  for (const user of [1, TENANT]) {
    await DB().prepare("INSERT INTO destinations (user_id, email, email_hash, token, verified_at, is_default, created_at) VALUES (?,?,?,?,1,1,1)")
      .bind(user, await encryptDestination(`u${user}@me.example`, env.DESTINATION_ENCRYPTION_KEY as string), await hashDestination(`u${user}@me.example`, env.DESTINATION_ENCRYPTION_KEY as string), `tok-${user}`).run();
  }
  await DB().prepare("INSERT INTO domains (id, user_id, is_global, domain, allow_custom_aliases, active, verified_at, created_at) VALUES (50,1,1,'shared.example.com',1,1,1,1)").run();
  await DB().prepare("INSERT INTO domains (id, user_id, is_global, domain, allow_custom_aliases, active, verified_at, created_at) VALUES (51,?,0,'mine.shared.example.com',1,1,1,1)").bind(TENANT).run();
});

test("administrative addresses on a shared domain are reserved for the operator", async () => {
  const create = (local_part: string, domain_id = 50, user = TENANT) => request("/api/aliases", "POST", { domain_id, local_part }, user).then((r) => r.status);
  for (const name of ["postmaster", "Admin", "administrator", "hostmaster", "webmaster", "abuse", "security", "noreply", "action"]) {
    expect(await create(name), name).toBe(400);
  }
  expect(await create("shopping")).toBe(200);
  expect(await create("postmaster", 51)).toBe(200);
  expect(await create("postmaster", 50, 1)).toBe(200);

  const key = generateApiToken();
  await DB().prepare("INSERT INTO api_keys (user_id, name, token_hash, token_prefix, created_at) VALUES (?,'k',?,?,1)").bind(TENANT, await sha256Hex(key), key.slice(0, 8)).run();
  const v1 = await createApp().request("/api/v1/aliases", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ domain: "shared.example.com", format: "custom", local_part: "webmaster" }) }, testEnv);
  expect(v1.status).toBe(422);
});

test("saving settings with the masked SES secret keeps the stored secret", async () => {
  expect((await request("/api/admin/settings", "PATCH", { ses_secret_access_key: "real-secret-value-123" }, 1, true)).status).toBe(200);
  const { settings } = await (await request("/api/admin/settings", "GET", undefined, 1)).json<any>();
  expect(settings.ses_secret_access_key.value).not.toContain("secret-value");
  expect((await request("/api/admin/settings", "PATCH", { ses_secret_access_key: settings.ses_secret_access_key.value }, 1, true)).status).toBe(200);
  const stored = await getEnvWithOverride(DB(), testEnv, "ses_secret_access_key");
  await DB().prepare("DELETE FROM settings WHERE key='ses_secret_access_key'").run();
  expect(stored).toBe("real-secret-value-123");
});

test("no guarded route runs without an identity, whatever the path contains", async () => {
  const app = createApp();
  const open = new Set(["/api/config", "/api/login", "/api/register", "/api/restore", "/api/logout", "/api/verify", "/api/unsubscribe"]);
  const routes = app.routes.filter((r) => r.method !== "ALL" && r.path.startsWith("/api/") && r.path.includes(":") && !open.has(r.path));
  expect(routes.length).toBeGreaterThan(8);
  for (const { method, path } of routes) {
    for (const suffix of ["%0A", "%0D%0A", "%E2%80%A8"]) {
      const target = path.replace(/:\w+/g, `1${suffix}`);
      const res = await app.request(target, { method, body: method === "GET" ? undefined : "{}", headers: { "Content-Type": "application/json" } }, testEnv);
      expect([401, 403], `${method} ${target}: ${res.status}`).toContain(res.status);
    }
  }
});

test("a reply keeps an unencoded UTF-8 subject", async () => {
  await q.createDomain(DB(), "cuttlepost.com", "real@me.com");
  await q.autoCreateAlias(DB(), (await q.getDomain(DB(), "cuttlepost.com"))!.id, "shop", "shop@cuttlepost.com");
  const alias = (await q.getAlias(DB(), "shop@cuttlepost.com"))!;
  await q.recordContact(DB(), alias.id, "boss@store.com", Date.now());
  const raw = utf8("From: real@me.com\r\nSubject: Re: Grüße 你好\r\n\r\nhi\r\n");
  const sent: any[] = [];
  await handleReply({ from: "real@me.com", to: "shop+boss=store.com@cuttlepost.com", headers: new Headers(), raw: new Response(raw as any).body!, rawSize: raw.length,
    setReject: vi.fn(), forward: vi.fn(), reply: vi.fn() } as unknown as ForwardableEmailMessage,
    { ...testEnv, SES_ACCESS_KEY_ID: "A", SES_SECRET_ACCESS_KEY: "s", SES_REGION: "us-east-1", __sesSend: async (_c: unknown, m: any) => { sent.push(m); return "mid"; } },
    { aliasLocal: "shop", externalSender: "boss@store.com" }, { spf: "PASS" });
  expect(atob(sent[0].rawBase64)).toContain(String.fromCharCode(...utf8("Subject: Re: Grüße 你好\r\n")));
});

test("percent-encoded API paths still get no-store and the right CORS policy", async () => {
  const app = createApp();
  const origin = "http://localhost:5173";

  const config = await app.request("/%61pi/config", { headers: { Origin: origin } }, testEnv);
  expect(config.status).toBe(200);
  expect(config.headers.get("Cache-Control")).toBe("no-store");
  expect(config.headers.get("Access-Control-Allow-Credentials")).toBe("true");

  const aliases = await app.request("/%61pi/aliases", { headers: { Origin: origin } }, testEnv);
  expect(aliases.status).toBe(401);
  expect(aliases.headers.get("Cache-Control")).toBe("no-store");

  for (const path of ["/%61pi/v1/aliases", "/api/%761/aliases"]) {
    const res = await app.request(path, { headers: { Origin: origin } }, testEnv);
    expect(res.status, path).toBe(401);
    expect(res.headers.get("Cache-Control"), path).toBe("no-store");
    expect(res.headers.get("Access-Control-Allow-Credentials"), path).toBeNull();
  }

  const contact = await app.request("/%61pi/contact", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: "{}",
  }, testEnv);
  expect(contact.headers.get("Cache-Control")).toBe("no-store");
  expect(contact.headers.get("Access-Control-Allow-Credentials")).toBeNull();

  const missing = await app.request("/%69nternal/missing", {}, {
    ...testEnv,
    ASSETS: { fetch: async () => new Response("spa", { status: 200 }) },
  });
  expect(missing.status).toBe(404);
  expect(missing.headers.get("Cache-Control")).toBe("no-store");
});
