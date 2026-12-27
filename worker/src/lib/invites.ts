/**
 * One-use registration invites.
 *
 * Codes are 192-bit random hex, shown once at creation and stored as SHA-256
 * only (the same scheme as API keys). Hex rather than base64url because links
 * are pasted into chat apps, which mangle a trailing "-" or "_".
 */

import { sha256Hex } from "./api-keys";
import { toHex } from "./bytes";

export const INVITE_LIFETIME_DAYS = [1, 7, 30] as const;
export const DEFAULT_INVITE_LIFETIME_DAYS = 7;
export const MAX_INVITE_NOTE_LENGTH = 100;

const CODE_PATTERN = /^[a-f0-9]{48}$/;
// Takes (code_hash, now). Shared by the check and the redemption so the two
// can never disagree about what counts as a live invite.
const REDEEMABLE = "code_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?";

export function generateInviteCode(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(24)));
}

/** Hash of a presented code, or null when it cannot be an invite at all. */
async function presentedHash(code: unknown): Promise<string | null> {
  const trimmed = typeof code === "string" ? code.trim() : "";
  return CODE_PATTERN.test(trimmed) ? sha256Hex(trimmed) : null;
}

/** Unknown, used, revoked and expired codes are all simply `false`. */
export async function isInviteRedeemable(db: D1Database, code: unknown): Promise<boolean> {
  const hash = await presentedHash(code);
  if (!hash) return false;
  return !!(await db.prepare(`SELECT 1 AS ok FROM invites WHERE ${REDEEMABLE}`).bind(hash, Date.now()).first());
}

/**
 * Create an ordinary user, redeeming `invite` in the same transaction.
 *
 * With `requireInvite`, the user row is only inserted while the invite is still
 * live, so racing requests produce exactly one account; returns null for the
 * losers. A failed insert (e.g. a passphrase collision) throws and rolls the
 * batch back, leaving the invite unspent. Without `requireInvite` (open
 * registration) a live invite is still spent, a dead one is ignored.
 */
export async function createUser(
  db: D1Database,
  user: { passphraseHash: string; passphraseVerifier: string; recoveryCodes: string },
  invite: unknown,
  requireInvite: boolean,
): Promise<number | null> {
  const codeHash = await presentedHash(invite) ?? "";
  const now = Date.now();
  const [inserted] = await db.batch([
    db.prepare(
      "INSERT INTO users (passphrase_hash, passphrase_verifier, created_at, recovery_codes) " +
      `SELECT ?, ?, ?, ? WHERE ? = 0 OR EXISTS (SELECT 1 FROM invites WHERE ${REDEEMABLE})`
    ).bind(user.passphraseHash, user.passphraseVerifier, now, user.recoveryCodes, requireInvite ? 1 : 0, codeHash, now),
    db.prepare(
      `UPDATE invites SET used_at = ?, used_by = (SELECT id FROM users WHERE passphrase_hash = ?) WHERE ${REDEEMABLE}`
    ).bind(now, user.passphraseHash, codeHash, now),
  ]);
  return inserted?.meta.changes === 1 ? inserted.meta.last_row_id : null;
}
