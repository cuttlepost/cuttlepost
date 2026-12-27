/**
 * Hard-delete helpers for account purge.
 *
 * hardDeleteUser  — full manual cascade for a single user id.
 * purgeDeletedAccounts — select tombstoned users past the 7-day window and hard-delete each.
 * pruneOldEvents — retention prune of the `events` table (scheduled).
 */

import { getNumericSetting } from "./settings";

/**
 * Permanently delete a user and all their owned rows, in child-before-parent order.
 * Mirrors the cascade in admin.ts DELETE /users/:id, extended to cover mfa,
 * passkey_credentials, push_devices, and api_keys.
 */
export async function hardDeleteUser(db: D1Database, userId: number): Promise<void> {
  // One atomic batch: child rows before parents, in order. db.batch() runs the
  // statements in a single transaction, so a transient failure can never leave
  // a half-purged account (which would orphan rows and re-enter the purge with
  // destinations already gone).
  await db.batch([
    db.prepare("DELETE FROM events WHERE detail IN (SELECT 'dest:' || id FROM destinations WHERE user_id = ?)").bind(userId),
    db.prepare("DELETE FROM events WHERE alias_id IN (SELECT id FROM aliases WHERE user_id = ?)").bind(userId),
    db.prepare("DELETE FROM contacts WHERE alias_id IN (SELECT id FROM aliases WHERE user_id = ?)").bind(userId),
    db.prepare("DELETE FROM reverse_map WHERE alias_id IN (SELECT id FROM aliases WHERE user_id = ?)").bind(userId),
    db.prepare("DELETE FROM blocks WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM mfa WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM passkey_credentials WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM aliases WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM destinations WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM domains WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM push_devices WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM api_keys WHERE user_id = ?").bind(userId),
    // Drop the invite they joined with too: its note may name them.
    db.prepare("DELETE FROM invites WHERE used_by = ?").bind(userId),
    db.prepare("DELETE FROM user_mail_activity WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
}

/**
 * Select all users whose deleted_at tombstone has passed the 7-day grace period
 * and permanently remove them. Returns the count of accounts purged.
 */
export async function purgeDeletedAccounts(db: D1Database, now: number): Promise<number> {
  const cutoff = now - 7 * 24 * 3_600_000;

  const result = await db.prepare(
    "SELECT id FROM users WHERE deleted_at IS NOT NULL AND deleted_at <= ?"
  ).bind(cutoff).all<{ id: number }>();
  const rows = result.results ?? [];

  for (const row of rows) {
    await hardDeleteUser(db, row.id);
  }

  return rows.length;
}

/**
 * Retention prune for the `events` table. Deletes rows older than
 * `events_retention_days` (a setting; -1 disables). Safe to run on a schedule:
 * the reply first-contact gate reads the durable `contacts` table, and every
 * operational window (rate limits, bounce suppression, distinct-recipient cap)
 * is far shorter than the retention period. Returns the number of rows deleted.
 */
export async function pruneOldEvents(db: D1Database, now: number): Promise<number> {
  const days = await getNumericSetting(db, "events_retention_days");
  if (days < 0) return 0; // retention disabled — keep events forever
  const cutoff = now - days * 24 * 3_600_000;
  const r = await db.prepare("DELETE FROM events WHERE ts < ?").bind(cutoff).run();
  return r.meta?.changes ?? 0;
}

export async function pruneExpiredRevokedSessions(db: D1Database, now: number): Promise<number> {
  const result = await db.prepare("DELETE FROM revoked_sessions WHERE expires_at <= ?")
    .bind(Math.floor(now / 1000)).run();
  return result.meta?.changes ?? 0;
}

/**
 * Forget invites nobody used 30 days after they lapsed, along with their notes.
 * Used invites stay until the account that redeemed them is purged.
 */
export async function pruneExpiredInvites(db: D1Database, now: number): Promise<number> {
  const result = await db.prepare("DELETE FROM invites WHERE used_at IS NULL AND expires_at <= ?")
    .bind(now - 30 * 24 * 3_600_000).run();
  return result.meta?.changes ?? 0;
}

/**
 * Drop lapsed rate-limit rows, whose keys can be visitors' IP addresses.
 * `reset_at` is in seconds for auth attempts and milliseconds for cooldowns;
 * anything above 1e11 can only be milliseconds.
 */
export async function pruneExpiredRateLimits(db: D1Database, now: number): Promise<number> {
  const result = await db.prepare(
    "DELETE FROM rate_limits WHERE reset_at <= CASE WHEN reset_at > 100000000000 THEN ?1 ELSE ?2 END"
  ).bind(now, Math.floor(now / 1000)).run();
  return result.meta?.changes ?? 0;
}
