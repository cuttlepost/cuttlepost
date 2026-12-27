-- One-use registration invites. Only the SHA-256 of a code is stored.
-- Redeemable while used_at and revoked_at are NULL and expires_at is in the future.
CREATE TABLE invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash TEXT NOT NULL UNIQUE,
  note TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  used_at INTEGER,
  used_by INTEGER REFERENCES users(id)
);
CREATE INDEX idx_invites_used_by ON invites(used_by);
