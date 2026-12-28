import { Hono } from "hono";
import type { AppEnv } from "../app";

export function statsRoutes() {
  const r = new Hono<AppEnv>();
  r.get("/stats", async (c) => {
    const db = c.env.DB;
    const userId = c.get("userId");
    const since = Date.now() - 24 * 3600_000;
    const [counts, byType, top, users] = await db.batch([
      db.prepare("SELECT COUNT(*) AS aliases, COALESCE(SUM(active = 1), 0) AS active FROM aliases WHERE user_id = ?").bind(userId),
      db.prepare(
        "SELECT e.type, COUNT(*) AS n FROM events e JOIN aliases a ON e.alias_id = a.id WHERE a.user_id = ? AND e.ts>=? GROUP BY e.type"
      ).bind(userId, since),
      db.prepare(
        "SELECT full_address, fwd_count, reply_count, blocked_count FROM aliases WHERE user_id = ? ORDER BY fwd_count DESC LIMIT 10"
      ).bind(userId),
      db.prepare("SELECT username, name FROM users WHERE id = ?").bind(userId),
    ]) as [
      D1Result<{ aliases: number; active: number }>, D1Result<{ type: string; n: number }>,
      D1Result, D1Result<{ username: string | null; name: string | null }>,
    ];
    const last24h: Record<string, number> = { forward: 0, reply: 0, block: 0, reject: 0, error: 0 };
    for (const row of byType.results) last24h[row.type] = row.n;
    const userRow = users.results[0];
    // Display precedence: self-set username → admin label name → fallback.
    const userName = userRow?.username || userRow?.name || (userId === 1 ? "Admin" : `User #${userId}`);
    return c.json({ totals: counts.results[0], last24h, topAliases: top.results, isAdmin: userId === 1, userName });
  });
  return r;
}
