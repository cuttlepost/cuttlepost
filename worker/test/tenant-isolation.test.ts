import { env } from "cloudflare:test";
import { beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/api/app";
import { handleInbound } from "../src/email/inbound";
import { signSession } from "../src/lib/auth/auth";
import { encryptDestination, hashDestination } from "../src/lib/crypto";
import { utf8 } from "../src/lib/bytes";
import { resetDb } from "./helpers";

const DB = () => env.DB as D1Database;
const TENANT = 7;
let testEnv: any; let sent: any[];

async function request(path: string, method = "GET", body?: unknown, userId = TENANT) {
  const cookie = "__Host-session=" + (await signSession("sek", userId, 3600));
  return createApp().request(path, { method, headers: { cookie, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }, testEnv);
}
async function addDestination(userId: number, email: string, verified: boolean, isDefault = 1) {
  const key = testEnv.DESTINATION_ENCRYPTION_KEY;
  await DB().prepare("INSERT INTO destinations (user_id, email, email_hash, token, verified_at, is_default, created_at) VALUES (?,?,?,?,?,?,1)")
    .bind(userId, await encryptDestination(email, key), await hashDestination(email, key), `tok-${userId}-${email}`, verified ? 1 : null, isDefault).run();
}
async function addDomain(fields: { id: number; user: number; domain: string; global?: 0 | 1; dest?: string | null; custom?: 0 | 1 }) {
  const dest = fields.dest ? await encryptDestination(fields.dest, testEnv.DESTINATION_ENCRYPTION_KEY) : null;
  await DB().prepare("INSERT INTO domains (id, user_id, is_global, domain, default_destination, verification_token, allow_custom_aliases, active, verified_at, created_at) VALUES (?,?,?,?,?,'domain-token',?,1,1,1)")
    .bind(fields.id, fields.user, fields.global ?? 0, fields.domain, dest, fields.custom ?? 0).run();
}
async function deliver(to: string, from = "alice@store.com", raw = `From: ${from}\r\nTo: ${to}\r\nSubject: Hi\r\n\r\nhello\r\n`) {
  await handleInbound({ from, to, headers: new Headers(), raw: new Response(raw).body!, rawSize: utf8(raw).length,
    setReject: vi.fn(), forward: vi.fn(), reply: vi.fn() } as unknown as ForwardableEmailMessage, testEnv);
}

beforeEach(async () => {
  sent = [];
  testEnv = { ...env, SESSION_SECRET: "sek", SES_ACCESS_KEY_ID: "AKIA", SES_SECRET_ACCESS_KEY: "s", SES_REGION: "us-east-1",
    __sesSend: async (_c: unknown, m: any) => { sent.push(m); return "mid"; } };
  await resetDb(DB());
  await DB().prepare("DELETE FROM destinations").run();
  await DB().prepare("DELETE FROM users WHERE id != 1").run();
  await DB().prepare("INSERT INTO users (id, passphrase_hash, created_at) VALUES (?,?,1)").bind(TENANT, "h7").run();
});

test("mail is not forwarded to a default destination that was never verified", async () => {
  await addDestination(TENANT, "stranger@victim.example", false);
  await addDomain({ id: 20, user: TENANT, domain: "t.example.com", dest: "global" });
  await deliver("anything@t.example.com");
  expect(sent).toHaveLength(0);
  const ev = await DB().prepare("SELECT detail FROM events WHERE type='reject'").first<{ detail: string }>();
  expect(ev?.detail).toBe("no_destination");

  await DB().prepare("UPDATE destinations SET verified_at = 5 WHERE user_id = ?").bind(TENANT).run();
  await deliver("anything@t.example.com");
  expect(sent.map((m) => m.to)).toEqual(["stranger@victim.example"]);
});

test("clearing an alias destination does not fall back to an unverified default", async () => {
  await addDestination(TENANT, "ok@me.example", true, 0);
  await addDestination(TENANT, "stranger@victim.example", false, 1);
  await addDomain({ id: 21, user: 1, domain: "shared.example.com", global: 1 });
  const created = await request("/api/aliases", "POST", { domain_id: 21, local_part: "x", destination: "ok@me.example" });
  expect(created.status).toBe(200);
  const { id } = await created.json<{ id: number }>();
  expect((await request(`/api/aliases/${id}`, "PATCH", { destination: null })).status).toBe(400);
});

test("shared domains do not expose their owner's destination or verification token", async () => {
  await addDomain({ id: 22, user: 1, domain: "shared.example.com", global: 1, dest: "admin@private.example" });
  await addDomain({ id: 23, user: TENANT, domain: "mine.example.com", dest: "me@private.example" });
  const res = await request("/api/domains");
  const text = await res.text();
  expect(text).not.toContain("admin@private.example");
  const rows = JSON.parse(text) as any[];
  const shared = rows.find((r) => r.id === 22);
  expect(shared).toMatchObject({ domain: "shared.example.com", default_destination: null, verification_token: null, user_id: 1 });
  expect(rows.find((r) => r.id === 23).default_destination).toBe("me@private.example");
  const admin = (await (await request("/api/domains", "GET", undefined, 1)).json<any[]>()).find((r) => r.id === 22);
  expect(admin).toMatchObject({ default_destination: "admin@private.example", verification_token: "domain-token" });
});

test("GET /domains does not return internal error text", async () => {
  await addDomain({ id: 24, user: TENANT, domain: "mine.example.com" });
  await DB().prepare("UPDATE domains SET default_destination = 'enc:v1:broken' WHERE id = 24").run();
  const res = await request("/api/domains");
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: "Internal error" });
});
