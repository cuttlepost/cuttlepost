import { env } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { createApp } from "../src/api/app";
import { sha256Hex } from "../src/lib/auth/api-keys";
import { generateInviteCode, isInviteRedeemable } from "../src/lib/auth/invites";
import { hashPassword } from "../src/lib/auth/auth";

// Registration caps wrap invite redemption: invited sign-ups count, and a
// capped one must leave its one-use invite intact.
const DB = () => env.DB as D1Database;
let testEnv: any;

beforeEach(async () => {
  const { saltHex, hashHex } = await hashPassword("hunter2");
  testEnv = { ...env, SESSION_SECRET: "sek", AUTH_PASSWORD_SALT: saltHex, AUTH_PASSWORD_HASH: hashHex };
  for (const table of ["usage_counters", "rate_limits", "invites", "settings"]) await DB().prepare(`DELETE FROM ${table}`).run();
  await DB().prepare("DELETE FROM users WHERE id != 1").run();
  await DB().prepare("INSERT INTO settings (key, value) VALUES ('registration_enabled', 'false')").run();
});

async function invite(): Promise<string> {
  const code = generateInviteCode();
  await DB().prepare("INSERT INTO invites (code_hash, created_at, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256Hex(code), Date.now(), Date.now() + 86_400_000).run();
  return code;
}
const signUp = (code: string, n: number, ip = "203.0.113.1") => createApp().request("/api/register", {
  method: "POST", headers: { "Content-Type": "application/json", "cf-connecting-ip": ip },
  body: JSON.stringify({ password: `horse-staple-battery-invited-${n}`, invite: code }),
}, testEnv);

test.each([["registrations_per_ip_daily"], ["registrations_global_daily"]])("%s applies to invited sign-ups without spending the invite", async (key) => {
  await DB().prepare("INSERT INTO settings (key, value) VALUES (?, '1')").bind(key).run();
  const [a, b] = [await invite(), await invite()];
  const responses = await Promise.all([signUp(a, 1), signUp(b, 2)]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 429]);
  const [won, lost] = responses[0]!.status === 200 ? [a, b] : [b, a];
  expect(await isInviteRedeemable(DB(), won)).toBe(false);
  expect(await isInviteRedeemable(DB(), lost)).toBe(true);
  await DB().prepare("UPDATE usage_counters SET reset_at = 1").run();
  expect((await signUp(lost, 3)).status).toBe(200);
});

test("losing a race for one invite does not use up a registration slot", async () => {
  await DB().prepare("INSERT INTO settings (key, value) VALUES ('registrations_per_ip_daily', '2')").run();
  const code = await invite();
  const statuses = (await Promise.all([signUp(code, 1), signUp(code, 2)])).map((r) => r.status).sort();
  expect(statuses).toEqual([200, 403]);
  expect((await signUp(await invite(), 3)).status).toBe(200);
});
