-- Abuse controls for deployments that accept registrations from strangers.

-- Counters for windowed caps (registrations, verification sends). `key` never
-- contains an address or IP in the clear: subjects are keyed digests.
CREATE TABLE usage_counters (
  key TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
CREATE INDEX idx_usage_counters_reset ON usage_counters(reset_at);

-- Per-user mail activity in one-minute buckets. Deleting an alias deletes its
-- events, so counting events would let a user reset their own hourly cap and
-- hide their bounces from the admin. This ledger is independent of both.
CREATE TABLE user_mail_activity (
  user_id INTEGER NOT NULL,
  bucket INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('forward', 'reply', 'bounce', 'complaint')),
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, bucket, kind)
);
CREATE INDEX idx_user_mail_activity_bucket ON user_mail_activity(bucket);

INSERT INTO user_mail_activity (user_id, bucket, kind, n)
SELECT a.user_id, (e.ts / 60000) * 60000, e.type, COUNT(*)
  FROM events e JOIN aliases a ON a.id = e.alias_id
 WHERE e.type IN ('forward', 'reply') AND e.detail IS NULL AND a.user_id IS NOT NULL
   AND e.ts >= (unixepoch() - 7 * 86400) * 1000
 GROUP BY a.user_id, (e.ts / 60000) * 60000, e.type;

INSERT INTO user_mail_activity (user_id, bucket, kind, n)
SELECT d.user_id, (e.ts / 60000) * 60000,
       CASE WHEN e.type = 'complaint' THEN 'complaint' ELSE 'bounce' END AS activity, COUNT(*)
  FROM events e JOIN destinations d ON d.id = CAST(substr(e.detail, 6) AS INTEGER)
 WHERE e.type IN ('bounce', 'soft_bounce', 'complaint') AND e.detail LIKE 'dest:%'
   AND e.ts >= (unixepoch() - 7 * 86400) * 1000
 GROUP BY d.user_id, (e.ts / 60000) * 60000, activity;

-- Hard bounces and complaints outlive the destination row, so deleting and
-- re-adding an address cannot clear them. Keyed by the destination HMAC.
CREATE TABLE suppressed_recipients (
  email_hash TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO suppressed_recipients (email_hash, reason, created_at)
SELECT email_hash, COALESCE(suppression_reason, 'hard_bounce'), suppressed_at
  FROM destinations
 WHERE suppression_class = 'hard' AND suppressed_at IS NOT NULL
   AND email_hash IS NOT NULL AND email_hash NOT LIKE '%@%';

-- Set when a verification email was withheld because the recipient is
-- suppressed. Admin-visible only: telling the user would reveal that someone
-- else on this deployment has used the address.
ALTER TABLE destinations ADD COLUMN verification_blocked_at INTEGER;

-- Remembers an admin's "email off" switch across self-service delete/restore.
-- NULL (accounts deleted before this migration) restores forwarding as before.
ALTER TABLE users ADD COLUMN forwarding_before_delete INTEGER;
