import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/api/app";
import { hashPassword, signFreshAuth, signSession } from "../src/lib/auth/auth";
import { hardDeleteUser, pruneExpiredInvites, purgeDeletedAccounts } from "../src/lib/purge";
import { createUser } from "../src/lib/auth/invites";

const DAY = 24 * 3_600_000;
const db = () => env.DB as D1Database;
let testEnv: any;
let nextIp = 0;

beforeAll(async () => {
  const { saltHex, hashHex } = await hashPassword("hunter2");
  testEnv = {
    ...env, SESSION_SECRET: "sek", AUTH_PASSWORD_SALT: saltHex, AUTH_PASSWORD_HASH: hashHex,
    APP_ORIGIN: "https://mail.example.net",
  };
});

beforeEach(async () => {
  await db().batch([
    db().prepare("DELETE FROM invites"),
    db().prepare("DELETE FROM rate_limits"),
    db().prepare("DELETE FROM users WHERE id > 1"),
    db().prepare("INSERT INTO settings (key, value, updated_at) VALUES ('registration_enabled', 'false', 0) ON CONFLICT(key) DO UPDATE SET value = 'false'"),
  ]);
});

async function cookies(userId = 1, fresh = true): Promise<string> {
  const session = `__Host-session=${await signSession("sek", userId, 3600)}`;
  return fresh ? `${session}; __Host-fresh-auth=${await signFreshAuth("sek", userId, 300)}` : session;
}

async function admin(method: string, path: string, body?: unknown, cookie?: string) {
  return createApp().request(`/api/admin${path}`, {
    method, headers: { cookie: cookie ?? await cookies(), "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, testEnv);
}

async function invite(body: unknown = {}): Promise<{ id: number; code: string; url: string; expires_at: number; note: string | null }> {
  const res = await admin("POST", "/invites", body);
  expect(res.status).toBe(201);
  return res.json();
}

/** Each public call comes from its own IP unless one is given. */
function publicPost(path: string, body: unknown, ip = `10.9.${nextIp >> 8}.${nextIp++ & 255}`) {
  return createApp().request(path, {
    method: "POST", headers: { "Content-Type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(body),
  }, testEnv);
}
const register = (password: string, code?: unknown, ip?: string) =>
  publicPost("/api/register", { password, ...(code === undefined ? {} : { invite: code }) }, ip);
const check = async (code: unknown, ip?: string) => (await publicPost("/api/invite/check", { code }, ip)).json();

const row = (id: number) => db().prepare("SELECT * FROM invites WHERE id = ?").bind(id)
  .first<{ code_hash: string; used_at: number | null; used_by: number | null; revoked_at: number | null }>();
const userCount = async () => (await db().prepare("SELECT COUNT(*) AS n FROM users WHERE id > 1").first<{ n: number }>())!.n;
const openRegistration = () => db().prepare("UPDATE settings SET value = 'true' WHERE key = 'registration_enabled'").run();

describe("admin invite management", () => {
  test("creates a link shown once and stores only a hash", async () => {
    const before = Date.now();
    const res = await admin("POST", "/invites", { note: "  Sam from work " });
    expect(res.status).toBe(201);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const created = await res.json() as Awaited<ReturnType<typeof invite>>;
    expect(created.code).toMatch(/^[a-f0-9]{48}$/);
    expect(created.url).toBe(`https://mail.example.net/#invite=${created.code}`);
    expect(created.note).toBe("Sam from work");
    expect(created.expires_at).toBeGreaterThanOrEqual(before + 7 * DAY);
    expect(created.expires_at).toBeLessThanOrEqual(Date.now() + 7 * DAY);

    expect(JSON.stringify(await row(created.id))).not.toContain(created.code);
    const list = await (await admin("GET", "/invites")).text();
    expect(list).not.toContain(created.code);
    expect(list).not.toContain((await row(created.id))!.code_hash);
    expect(JSON.parse(list).invites).toMatchObject([{ id: created.id, note: "Sam from work", status: "active" }]);
  });

  test.each([1, 7, 30])("accepts a %i day lifetime", async (days) => {
    const created = await invite({ expires_in_days: days });
    expect(Math.round((created.expires_at - Date.now()) / DAY)).toBe(days);
  });

  test.each([0, 2, 365, -1, "7", null, [7]].map(value => [value]))("lifetime %j never exceeds the allowed choices", async (value) => {
    const res = await admin("POST", "/invites", { expires_in_days: value });
    // null means "not chosen" and falls back to the default.
    expect(res.status).toBe(value === null ? 201 : 400);
  });

  test("rejects an unusable note", async () => {
    expect((await admin("POST", "/invites", { note: "x".repeat(101) })).status).toBe(400);
    expect((await admin("POST", "/invites", { note: 5 })).status).toBe(400);
  });

  test("creation needs fresh auth, revocation only an admin session", async () => {
    const stale = await cookies(1, false);
    const res = await admin("POST", "/invites", {}, stale);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "fresh_auth_required" });
    const { id } = await invite();
    expect((await admin("DELETE", `/invites/${id}`, undefined, stale)).status).toBe(200);
  });

  test("ordinary users and visitors cannot manage invites", async () => {
    await db().prepare("INSERT INTO users (id, passphrase_hash, created_at) VALUES (50, 'h50', 1)").run();
    const cookie = await cookies(50);
    for (const [method, path] of [["GET", "/invites"], ["POST", "/invites"], ["DELETE", "/invites/1"]] as const) {
      expect((await admin(method, path, method === "POST" ? {} : undefined, cookie)).status).toBe(403);
      expect((await admin(method, path, method === "POST" ? {} : undefined, "")).status).toBe(401);
    }
  });

  test("a missing APP_ORIGIN fails without leaving an unusable invite", async () => {
    const res = await createApp().request("/api/admin/invites", {
      method: "POST", headers: { cookie: await cookies(), "Content-Type": "application/json" }, body: "{}",
    }, { ...testEnv, APP_ORIGIN: undefined });
    expect(res.status).toBe(500);
    expect((await (await admin("GET", "/invites")).json() as any).invites).toEqual([]);
  });

  test("lists every status, and refuses to revoke a used or unknown invite", async () => {
    const [used, revoked, expired, active] = [await invite(), await invite(), await invite(), await invite()];
    const reg = await register("invited-passphrase-status", used!.code);
    const { userId } = await reg.json() as { userId: number };
    await admin("DELETE", `/invites/${revoked!.id}`);
    await db().prepare("UPDATE invites SET expires_at = 1 WHERE id = ?").bind(expired!.id).run();

    const { invites } = await (await admin("GET", "/invites")).json() as any;
    expect(Object.fromEntries(invites.map((i: any) => [i.id, i.status]))).toEqual({
      [used!.id]: "used", [revoked!.id]: "revoked", [expired!.id]: "expired", [active!.id]: "active",
    });
    expect(invites.find((i: any) => i.id === used!.id).used_by).toBe(userId);
    expect((await admin("DELETE", `/invites/${used!.id}`)).status).toBe(409);
    expect((await admin("DELETE", "/invites/999999")).status).toBe(404);
    expect((await admin("DELETE", "/invites/nope")).status).toBe(400);
  });
});

describe("redeeming an invite", () => {
  test("creates one ordinary account while registration is closed", async () => {
    const { id, code } = await invite();
    expect(await check(code)).toEqual({ valid: true });
    const res = await register("invited-passphrase-first", code);
    expect(res.status).toBe(200);
    const { userId, recovery_codes } = await res.json() as { userId: number; recovery_codes: string[] };
    expect(userId).toBeGreaterThan(1);
    expect(recovery_codes.length).toBeGreaterThan(0);
    expect(await row(id)).toMatchObject({ used_by: userId, used_at: expect.any(Number) });
    expect((await admin("GET", "/users", undefined, await cookies(userId))).status).toBe(403);

    expect(await check(code)).toEqual({ valid: false });
    expect((await register("invited-passphrase-second", code)).status).toBe(403);
    expect(await userCount()).toBe(1);
  });

  test("closed registration without an invite is unchanged", async () => {
    for (const code of [undefined, "", null]) {
      const res = await register("uninvited-passphrase-1", code);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "Registration is currently disabled" });
    }
  });

  test("concurrent registrations redeem an invite once", async () => {
    const { id, code } = await invite();
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => register(`racing-passphrase-number-${i}`, code)));
    expect(results.map(r => r.status).sort()).toEqual([200, 403, 403, 403, 403, 403]);
    const winner = await results.find(r => r.status === 200)!.json() as { userId: number };
    expect(await userCount()).toBe(1);
    expect((await row(id))!.used_by).toBe(winner.userId);
  });

  test("the write itself refuses a spent invite, whatever an earlier check said", async () => {
    // Skips the route's early check: both callers already believe the code is live.
    const { code } = await invite();
    const create = (n: number) => createUser(db(), { passphraseHash: `race${n}`, passphraseVerifier: "v", recoveryCodes: "[]" }, code, true);
    const ids = await Promise.all([create(1), create(2), create(3)]);
    expect(ids.filter(id => id !== null)).toHaveLength(1);
    expect(await userCount()).toBe(1);
  });

  test("a failed registration does not burn the invite", async () => {
    const first = await invite();
    expect((await register("already-taken-passphrase", first.code)).status).toBe(200);
    const { id, code } = await invite();
    expect((await register("short", code)).status).toBe(400);
    expect((await register("already-taken-passphrase", code)).status).toBe(409);
    expect(await row(id)).toMatchObject({ used_at: null, used_by: null });
    expect(await check(code)).toEqual({ valid: true });
    expect((await register("a-different-passphrase", code)).status).toBe(200);
  });

  test("unknown, malformed, used, revoked and expired codes look identical", async () => {
    const taken = "existing-user-passphrase";
    const [used, revoked, expired] = [await invite(), await invite(), await invite()];
    expect((await register(taken, used!.code)).status).toBe(200);
    await admin("DELETE", `/invites/${revoked!.id}`);
    await db().prepare("UPDATE invites SET expires_at = ? WHERE id = ?").bind(Date.now() - 1, expired!.id).run();

    const seen = new Set<string>();
    for (const code of ["0".repeat(48), "nonsense", used!.code, revoked!.code, expired!.code]) {
      const checked = await publicPost("/api/invite/check", { code });
      // An existing passphrase must not turn the refusal into a 409.
      const refused = await register(taken, code);
      seen.add(JSON.stringify([
        checked.status, await checked.text(), refused.status, await refused.text(),
        [...checked.headers].sort(), [...refused.headers].sort(),
      ]));
    }
    expect(seen.size).toBe(1);
    expect([...seen][0]).toContain("invite_invalid");
    expect(await userCount()).toBe(1);
  });

  test("with open registration a live invite is spent and a dead one ignored", async () => {
    await openRegistration();
    const { id, code } = await invite();
    const first = await register("open-registration-pass-1", code);
    expect(first.status).toBe(200);
    const { userId } = await first.json() as { userId: number };
    expect((await register("open-registration-pass-2", code)).status).toBe(200);
    expect((await register("open-registration-pass-3")).status).toBe(200);
    expect(await userCount()).toBe(3);
    expect((await row(id))!.used_by).toBe(userId);
  });

  test("native clients still get their token", async () => {
    const { code } = await invite();
    const res = await createApp().request("/api/register", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Auth-Mode": "token" },
      body: JSON.stringify({ password: "native-invited-passphrase", invite: code }),
    }, testEnv);
    expect(await res.json()).toMatchObject({ ok: true, token: expect.any(String), fresh_auth: expect.any(String) });
  });
});

describe("POST /api/invite/check", () => {
  test("is JSON-only and tolerates junk bodies", async () => {
    const form = await createApp().request("/api/invite/check", { method: "POST", body: "code=x" }, testEnv);
    expect(form.status).toBe(415);
    for (const body of [null, {}, { code: 5 }, [], { code: ["x"] }]) {
      const res = await publicPost("/api/invite/check", body);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ valid: false });
    }
  });

  test("dead codes are rate limited per IP; a live one costs nothing", async () => {
    const { code } = await invite();
    for (let i = 0; i < 12; i++) expect(await check(code, "10.0.0.1")).toEqual({ valid: true });
    for (let i = 0; i < 10; i++) expect(await check("nope", "10.0.0.2")).toEqual({ valid: false });
    expect((await publicPost("/api/invite/check", { code }, "10.0.0.2")).status).toBe(429);
    expect((await register("rate-limited-passphrase", code, "10.0.0.2")).status).toBe(429);
  });

  test("bad invites on /register draw on the same budget", async () => {
    for (let i = 0; i < 10; i++) expect((await register("guessing-passphrase-1", "nope", "10.0.0.3")).status).toBe(403);
    expect((await register("guessing-passphrase-1", "nope", "10.0.0.3")).status).toBe(429);
  });
});

describe("cleanup", () => {
  async function joined(password: string) {
    const { id, code } = await invite({ note: "Personal note" });
    const { userId } = await (await register(password, code)).json() as { userId: number };
    return { id, code, userId };
  }

  test("deleting or purging an invited account succeeds and forgets its invite", async () => {
    const a = await joined("to-be-hard-deleted-now");
    const b = await joined("to-be-purged-by-the-cron");
    const keep = await joined("somebody-else-entirely");

    expect((await admin("DELETE", `/users/${a.userId}`)).status).toBe(200);
    await db().prepare("UPDATE users SET deleted_at = ?, active = 0 WHERE id = ?").bind(Date.now() - 8 * DAY, b.userId).run();
    expect(await purgeDeletedAccounts(db(), Date.now())).toBe(1);

    expect(await row(a.id)).toBeNull();
    expect(await row(b.id)).toBeNull();
    expect((await row(keep.id))!.used_by).toBe(keep.userId);
    // Forgotten is not the same as reusable.
    expect((await register("second-try-with-old-link", a.code)).status).toBe(403);
    await hardDeleteUser(db(), keep.userId);
    expect(await userCount()).toBe(0);
  });

  test("the cron drops long-lapsed unused invites only", async () => {
    const used = await joined("still-a-member-of-this");
    const [old, recent, live] = [await invite(), await invite(), await invite()];
    const now = Date.now();
    await db().batch([
      db().prepare("UPDATE invites SET expires_at = ? WHERE id IN (?, ?)").bind(now - 31 * DAY, used.id, old!.id),
      db().prepare("UPDATE invites SET expires_at = ? WHERE id = ?").bind(now - 5 * DAY, recent!.id),
    ]);
    expect(await pruneExpiredInvites(db(), now)).toBe(1);
    expect(await row(old!.id)).toBeNull();
    for (const id of [used.id, recent!.id, live!.id]) expect(await row(id)).not.toBeNull();
  });
});
