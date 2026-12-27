import type { Context, MiddlewareHandler } from "hono";
import type { AppEnv } from "../api/app";
import { sha256Base64url } from "./auth";
import { claimCounters, releaseCounters } from "../db/abuse";
import { getNumericSetting } from "./settings";

const MAX_ATTEMPTS = 10;
const WINDOW_SECONDS = 3600;

export function sourceIp(c: Context<AppEnv>): string {
  if (c.env.ENVIRONMENT === "self-hosted") {
    // The self-hosted wrapper must replace this header at its trusted
    // socket/proxy boundary. Never fall back to caller-controlled forwarding headers.
    return c.req.header("x-hidemyemail-client-ip") || "unknown";
  }
  return c.req.header("cf-connecting-ip") || "unknown";
}

/**
 * The rate-limit identity for a source address. One IPv6 customer controls at
 * least a /64, so limiting full addresses would limit nothing.
 */
export function ipBucket(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.toLowerCase().split("%", 1)[0]!.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined
    ? left
    : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  const prefix = groups.slice(0, 4);
  if (prefix.length < 4 || prefix.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return ip;
  return `${prefix.map((group) => parseInt(group, 16).toString(16)).join(":")}::/64`;
}

/** Thrown by `withRegistrationSlot` when a daily registration cap is spent. */
export class RegistrationLimitError extends Error {
  constructor() { super("Too many new accounts have been created. Please try again tomorrow."); }
}

/**
 * Run `create` holding one successful registration from the per-IP and
 * deployment-wide daily allowances. `rateLimitFailures` refunds successes, so
 * it does not bound account creation.
 *
 * The slot is claimed first: over a cap `create` never runs, so it cannot spend
 * anything of its own (such as a one-use invite). The slot is handed back when
 * `create` throws or resolves to null, i.e. when no account came to exist.
 */
export async function withRegistrationSlot<T>(c: Context<AppEnv>, create: () => Promise<T | null>): Promise<T | null> {
  const db = c.env.DB;
  const [perIp, total] = await Promise.all([
    getNumericSetting(db, "registrations_per_ip_daily"),
    getNumericSetting(db, "registrations_global_daily"),
  ]);
  // Keyed with the session secret: a bare hash of an IPv4 address is reversible.
  const source = await sha256Base64url(`registration:${c.env.SESSION_SECRET}:${ipBucket(sourceIp(c))}`);
  const holds = await claimCounters(db, [
    { key: `register:ip:${source}`, cap: perIp },
    { key: "register:all", cap: total },
  ], Date.now());
  if (!holds) throw new RegistrationLimitError();

  let created: T | null = null;
  try {
    created = await create();
    return created;
  } finally {
    // Best effort: a leaked slot only makes the cap stricter until it resets.
    if (created === null) await releaseCounters(db, holds).catch(() => {});
  }
}

const FAILURE_MARKER = "X-HideMyEmail-Auth-Failure";

async function reserveAttempt(ip: string, db: D1Database): Promise<number | null> {
  const now = Math.floor(Date.now() / 1000);
  const resetAt = now + WINDOW_SECONDS;
  const result = await db.prepare(
    "INSERT INTO rate_limits (ip, attempts, reset_at) VALUES (?, 1, ?) " +
    "ON CONFLICT(ip) DO UPDATE SET attempts = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.attempts + 1 END, " +
    "reset_at = CASE WHEN rate_limits.reset_at <= ? THEN excluded.reset_at ELSE rate_limits.reset_at END " +
    "WHERE rate_limits.reset_at <= ? OR rate_limits.attempts < ? RETURNING reset_at"
  ).bind(ip, resetAt, now, now, now, MAX_ATTEMPTS).first<{ reset_at: number }>();
  return result?.reset_at ?? null;
}

async function refundAttempt(ip: string, resetAt: number, db: D1Database): Promise<void> {
  await db.prepare(
    "UPDATE rate_limits SET attempts = MAX(attempts - 1, 0) WHERE ip = ? AND reset_at = ?"
  ).bind(ip, resetAt).run();
}

export function markFailedAttempt(c: Context<AppEnv>): void {
  c.header(FAILURE_MARKER, "1");
}

export function rateLimitFailures(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const ip = ipBucket(sourceIp(c));
    const resetAt = await reserveAttempt(ip, c.env.DB);
    if (resetAt === null) return c.json({ error: "Too many attempts" }, 429);
    let routeError: unknown;
    let routeThrew = false;
    try {
      await next();
    } catch (error) {
      routeError = error;
      routeThrew = true;
    } finally {
      const charged = c.res.headers.get(FAILURE_MARKER) === "1";
      c.res.headers.delete(FAILURE_MARKER);
      if (!charged) {
        try {
          await refundAttempt(ip, resetAt, c.env.DB);
        } catch {
          // Cleanup is best-effort: leaking DB details or replacing a route error
          // is worse than conservatively retaining one rate-limit reservation.
        }
      }
    }
    if (routeThrew) throw routeError;
  };
}

export async function consumeAuthArtifactHash(db: D1Database, hash: string, expiresAt: number): Promise<boolean> {
  const results = await db.batch([
    db.prepare("DELETE FROM consumed_auth_artifacts WHERE expires_at <= unixepoch()"),
    db.prepare(
      "INSERT OR IGNORE INTO consumed_auth_artifacts (artifact_hash, expires_at) SELECT ?, ? WHERE ? > unixepoch()"
    ).bind(hash, expiresAt, expiresAt),
  ]);
  return results[1]?.meta.changes === 1;
}

export async function consumeAuthArtifact(db: D1Database, token: string, expiresAt: number): Promise<boolean> {
  return consumeAuthArtifactHash(db, await sha256Base64url(token), expiresAt);
}

export async function finalizePasskeyAssertion(
  db: D1Database,
  token: string,
  expiresAt: number,
  credentialId: string,
  oldCounter: number,
  newCounter: number,
  parent?: { artifactHash: string; expiresAt: number },
): Promise<boolean> {
  const childHash = await sha256Base64url(token);
  await db.prepare("DELETE FROM consumed_auth_artifacts WHERE expires_at <= unixepoch()").run();
  try {
    const statements = [
      db.prepare("UPDATE passkey_credentials SET sign_count = ? WHERE id = ? AND sign_count = ?")
        .bind(newCounter, credentialId, oldCounter),
      // The NOT NULL constraint turns a lost CAS or expiry into a transaction
      // rollback; a duplicate artifact does the same through its primary key.
      db.prepare(
        "INSERT INTO consumed_auth_artifacts (artifact_hash, expires_at) VALUES (?, CASE WHEN changes() = 1 AND ? > unixepoch() THEN ? ELSE NULL END)"
      ).bind(childHash, expiresAt, expiresAt),
    ];
    if (parent) {
      statements.push(db.prepare(
        "INSERT INTO consumed_auth_artifacts (artifact_hash, expires_at) VALUES (?, CASE WHEN ? > unixepoch() THEN ? ELSE NULL END)"
      ).bind(parent.artifactHash, parent.expiresAt, parent.expiresAt));
    }
    await db.batch(statements);
    return true;
  } catch (error) {
    const message = String(error);
    if (message.includes("UNIQUE constraint failed: consumed_auth_artifacts.artifact_hash") ||
        message.includes("NOT NULL constraint failed: consumed_auth_artifacts.expires_at")) return false;
    throw error;
  }
}

export async function finalizeMfaBackupCode(
  db: D1Database,
  challenge: string,
  expiresAt: number,
  userId: number,
  oldCodes: string,
  newCodes: string,
): Promise<boolean> {
  const artifactHash = await sha256Base64url(challenge);
  await db.prepare("DELETE FROM consumed_auth_artifacts WHERE expires_at <= unixepoch()").run();
  try {
    await db.batch([
      db.prepare("UPDATE mfa SET totp_backup_codes = ? WHERE user_id = ? AND totp_backup_codes = ?")
        .bind(newCodes, userId, oldCodes),
      db.prepare(
        "INSERT INTO consumed_auth_artifacts (artifact_hash, expires_at) VALUES (?, CASE WHEN changes() = 1 AND ? > unixepoch() THEN ? ELSE NULL END)"
      ).bind(artifactHash, expiresAt, expiresAt),
    ]);
    return true;
  } catch (error) {
    const message = String(error);
    if (message.includes("UNIQUE constraint failed: consumed_auth_artifacts.artifact_hash") ||
        message.includes("NOT NULL constraint failed: consumed_auth_artifacts.expires_at")) return false;
    throw error;
  }
}

export async function finalizeMfaTotp(
  db: D1Database,
  challenge: string,
  expiresAt: number,
  userId: number,
  counter: number,
): Promise<boolean> {
  const artifactHash = await sha256Base64url(challenge);
  await db.prepare("DELETE FROM consumed_auth_artifacts WHERE expires_at <= unixepoch()").run();
  try {
    await db.batch([
      db.prepare(
        "UPDATE mfa SET totp_last_used_counter = ? WHERE user_id = ? AND (totp_last_used_counter IS NULL OR totp_last_used_counter < ?)"
      ).bind(counter, userId, counter),
      db.prepare(
        "INSERT INTO consumed_auth_artifacts (artifact_hash, expires_at) VALUES (?, CASE WHEN changes() = 1 AND ? > unixepoch() THEN ? ELSE NULL END)"
      ).bind(artifactHash, expiresAt, expiresAt),
    ]);
    return true;
  } catch (error) {
    const message = String(error);
    if (message.includes("UNIQUE constraint failed: consumed_auth_artifacts.artifact_hash") ||
        message.includes("NOT NULL constraint failed: consumed_auth_artifacts.expires_at")) return false;
    throw error;
  }
}
