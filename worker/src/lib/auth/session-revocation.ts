import { sha256Base64url } from "./auth";

async function revocationQuery(db: D1Database, token: string): Promise<D1PreparedStatement> {
  return db.prepare("SELECT 1 AS revoked FROM revoked_sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(await sha256Base64url(token), Math.floor(Date.now() / 1000));
}

export async function isSessionRevoked(db: D1Database, token: string): Promise<boolean> {
  return !!await (await revocationQuery(db, token)).first();
}

export interface SessionUser { active: number; deleted_at: number | null; auth_version: number }

/** Both checks every signed-in request needs, in one trip to the database. */
export async function loadSession(db: D1Database, token: string, userId: number): Promise<{ revoked: boolean; user: SessionUser | null }> {
  const [revoked, user] = await db.batch([
    await revocationQuery(db, token),
    db.prepare("SELECT active, deleted_at, auth_version FROM users WHERE id = ?").bind(userId),
  ]);
  return { revoked: revoked!.results.length > 0, user: (user!.results[0] as SessionUser | undefined) ?? null };
}

export async function revokeSession(db: D1Database, token: string, expiresAt: number): Promise<void> {
  await db.prepare("INSERT OR REPLACE INTO revoked_sessions (token_hash, expires_at, revoked_at) VALUES (?, ?, ?)")
    .bind(await sha256Base64url(token), expiresAt, Date.now()).run();
}
