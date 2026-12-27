/**
 * Durable state behind the public-registration abuse controls: windowed
 * counters, the per-user mail ledger, and recipient suppression.
 */

import { getNumericSetting } from "../lib/settings";

export const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const ACTIVITY_BUCKET_MS = 60_000;
/** How long the per-user ledger is kept; the admin view reads seven days. */
const ACTIVITY_RETENTION_MS = 8 * DAY_MS;

/** The operator account. Per-user caps never apply to it. */
const ADMIN_USER_ID = 1;

/** Read a per-user cap, exempting the operator so upgrades cannot lock them out. */
export async function getUserCap(db: D1Database, userId: number, key: string): Promise<number> {
  return userId === ADMIN_USER_ID ? -1 : getNumericSetting(db, key);
}

// ── Windowed counters ───────────────────────────────────────────────────────

export interface CounterClaim { key: string; cap: number }
export interface CounterHold { key: string; reset_at: number }

/**
 * Claim one unit from every counter, or from none of them. A counter's window
 * opens on its first claim and lasts `windowMs`. A negative cap is unlimited
 * but still counted, so enabling it later takes effect immediately.
 *
 * This is a single statement on purpose: the check and the increment cannot
 * interleave with another request's.
 */
export async function claimCounters(
  db: D1Database, claims: CounterClaim[], now: number, windowMs = DAY_MS,
): Promise<CounterHold[] | null> {
  const result = await db.prepare(
    "WITH claims AS (SELECT json_extract(value,'$.key') AS key, json_extract(value,'$.cap') AS cap FROM json_each(?1)) " +
    "INSERT INTO usage_counters (key, n, reset_at) " +
    "SELECT claims.key, 1, ?3 FROM claims WHERE NOT EXISTS (" +
    "SELECT 1 FROM claims c LEFT JOIN usage_counters u ON u.key = c.key AND u.reset_at > ?2 " +
    "WHERE c.cap >= 0 AND COALESCE(u.n, 0) >= c.cap) " +
    "ON CONFLICT(key) DO UPDATE SET " +
    "n = CASE WHEN usage_counters.reset_at <= ?2 THEN 1 ELSE usage_counters.n + 1 END, " +
    "reset_at = CASE WHEN usage_counters.reset_at <= ?2 THEN excluded.reset_at ELSE usage_counters.reset_at END " +
    "RETURNING key, reset_at"
  ).bind(JSON.stringify(claims), now, now + windowMs).all<CounterHold>();
  const holds = result.results ?? [];
  return holds.length === claims.length ? holds : null;
}

/** Give back claims whose action never happened. A window that has since rolled over is left alone. */
export async function releaseCounters(db: D1Database, holds: CounterHold[]): Promise<void> {
  if (holds.length === 0) return;
  await db.batch(holds.map((hold) => db.prepare(
    "UPDATE usage_counters SET n = MAX(n - 1, 0) WHERE key = ? AND reset_at = ?"
  ).bind(hold.key, hold.reset_at)));
}

// ── Per-user mail ledger ────────────────────────────────────────────────────

export type MailActivityKind = "forward" | "reply" | "bounce" | "complaint";

/** Start of the ledger bucket containing `ts`. */
export function activityBucket(ts: number): number {
  return Math.floor(ts / ACTIVITY_BUCKET_MS) * ACTIVITY_BUCKET_MS;
}

/** Statement recording one event against a user, for inclusion in a fenced batch. */
export function recordMailActivity(db: D1Database, userId: number, kind: MailActivityKind, now: number): D1PreparedStatement {
  return db.prepare(
    "INSERT INTO user_mail_activity (user_id, bucket, kind, n) VALUES (?, ?, ?, 1) " +
    "ON CONFLICT(user_id, bucket, kind) DO UPDATE SET n = n + 1"
  ).bind(userId, activityBucket(now), kind);
}

/**
 * Whether a user is at their hourly cap, using the same terms as the
 * reservation predicate in `reserveMailQuota`. Only for labelling a refusal
 * that has already happened; never use it to admit mail.
 */
export async function userMailCapReached(db: D1Database, userId: number, cap: number, now: number): Promise<boolean> {
  if (cap < 0) return false;
  const hour = now - HOUR_MS;
  const row = await db.prepare(
    "SELECT (SELECT COALESCE(SUM(n),0) FROM user_mail_activity WHERE user_id=?1 AND kind IN ('forward','reply') AND bucket>=?2) + " +
    "(SELECT COUNT(*) FROM mail_quota_reservations r JOIN aliases a ON a.id=r.alias_id WHERE a.user_id=?1 " +
    "AND ((r.state='accepted' AND r.created_at>=?3) OR (r.state!='accepted' AND r.expires_at>?4))) AS n"
  ).bind(userId, activityBucket(hour), hour, now).first<{ n: number }>();
  return (row?.n ?? 0) >= cap;
}

export interface UserActivity { forwards_24h: number; replies_24h: number; bounces_7d: number; complaints_7d: number }

/** Recent mail volume and SES feedback for every user that has any. */
export async function mailActivityByUser(db: D1Database, now: number): Promise<Map<number, UserActivity>> {
  const rows = await db.prepare(
    "SELECT user_id, " +
    "SUM(CASE WHEN kind='forward' AND bucket>=?1 THEN n ELSE 0 END) AS forwards_24h, " +
    "SUM(CASE WHEN kind='reply' AND bucket>=?1 THEN n ELSE 0 END) AS replies_24h, " +
    "SUM(CASE WHEN kind='bounce' THEN n ELSE 0 END) AS bounces_7d, " +
    "SUM(CASE WHEN kind='complaint' THEN n ELSE 0 END) AS complaints_7d " +
    "FROM user_mail_activity WHERE bucket>=?2 GROUP BY user_id"
  ).bind(activityBucket(now - DAY_MS), activityBucket(now - 7 * DAY_MS)).all<UserActivity & { user_id: number }>();
  return new Map((rows.results ?? []).map(({ user_id, ...activity }) => [user_id, activity]));
}

// ── Recipient suppression ───────────────────────────────────────────────────

/** Statement recording that a recipient must not be sent verification mail. */
export function suppressRecipient(db: D1Database, emailHash: string, reason: "hard_bounce" | "complaint", now: number): D1PreparedStatement {
  return db.prepare(
    "INSERT OR IGNORE INTO suppressed_recipients (email_hash, reason, created_at) VALUES (?, ?, ?)"
  ).bind(emailHash, reason, now);
}

export async function isRecipientSuppressed(db: D1Database, emailHashes: string[]): Promise<boolean> {
  const row = await db.prepare(
    "SELECT 1 AS n FROM suppressed_recipients WHERE email_hash IN (SELECT value FROM json_each(?)) LIMIT 1"
  ).bind(JSON.stringify(emailHashes)).first<{ n: number }>();
  return !!row;
}

export async function clearRecipientSuppression(db: D1Database, emailHashes: string[]): Promise<void> {
  await db.prepare(
    "DELETE FROM suppressed_recipients WHERE email_hash IN (SELECT value FROM json_each(?))"
  ).bind(JSON.stringify(emailHashes)).run();
}

// ── Retention ───────────────────────────────────────────────────────────────

/** Scheduled prune of expired counters and ledger rows past their window. */
export async function pruneAbuseState(db: D1Database, now: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM usage_counters WHERE reset_at <= ?").bind(now),
    db.prepare("DELETE FROM user_mail_activity WHERE bucket < ?").bind(now - ACTIVITY_RETENTION_MS),
  ]);
}
