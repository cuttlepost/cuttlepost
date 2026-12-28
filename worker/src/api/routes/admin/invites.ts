import type { Hono } from "hono";
import type { AppEnv } from "../../app";
import { sha256Hex } from "../../../lib/auth/api-keys";
import { DEFAULT_INVITE_LIFETIME_DAYS, INVITE_LIFETIME_DAYS, MAX_INVITE_NOTE_LENGTH, generateInviteCode } from "../../../lib/auth/invites";
import { getRpFromOrigin } from "../../../lib/auth/webauthn";
import { freshAuthRequired, hasFreshAuth } from "../../auth-helpers";

interface InviteRow {
  id: number;
  note: string | null;
  created_at: number;
  expires_at: number;
  revoked_at: number | null;
  used_at: number | null;
  used_by: number | null;
}

function inviteStatus(row: InviteRow, now: number): "active" | "used" | "revoked" | "expired" {
  if (row.used_at !== null) return "used";
  if (row.revoked_at !== null) return "revoked";
  return row.expires_at > now ? "active" : "expired";
}

export function registerAdminInviteRoutes(r: Hono<AppEnv>) {
  r.get("/invites", async (c) => {
    const rows = await c.env.DB.prepare(
      "SELECT id, note, created_at, expires_at, revoked_at, used_at, used_by FROM invites ORDER BY id DESC"
    ).all<InviteRow>();
    const now = Date.now();
    return c.json({ invites: rows.results.map(row => ({ ...row, status: inviteStatus(row, now) })) });
  });

  // Fresh-auth gated like the other admin action that mints a sign-in
  // credential (user recovery links).
  r.post("/invites", async (c) => {
    if (!(await hasFreshAuth(c))) return freshAuthRequired(c);
    const body = await c.req.json<{ expires_in_days?: unknown; note?: unknown } | null>().catch(() => null);

    const days = body?.expires_in_days ?? DEFAULT_INVITE_LIFETIME_DAYS;
    if (!INVITE_LIFETIME_DAYS.some(allowed => allowed === days)) {
      return c.json({ error: "Expiry must be 1, 7 or 30 days" }, 400);
    }
    const rawNote = body?.note ?? "";
    if (typeof rawNote !== "string" || rawNote.trim().length > MAX_INVITE_NOTE_LENGTH) {
      return c.json({ error: `Note must be ${MAX_INVITE_NOTE_LENGTH} characters or fewer` }, 400);
    }
    const note = rawNote.trim() || null;

    // Resolve the link's origin before storing anything: an invite whose link
    // could not be shown would be unusable.
    let origin: string;
    try {
      origin = getRpFromOrigin(c.env.APP_ORIGIN).expectedOrigin;
    } catch {
      return c.json({ error: "Set APP_ORIGIN before creating invites" }, 500);
    }

    const code = generateInviteCode();
    const now = Date.now();
    const expiresAt = now + (days as number) * 24 * 3_600_000;
    const created = await c.env.DB.prepare(
      "INSERT INTO invites (code_hash, note, created_at, expires_at) SELECT ?, ?, ?, ? " +
      "WHERE EXISTS (SELECT 1 FROM users WHERE id = 1 AND active = 1 AND deleted_at IS NULL AND auth_version = ?)"
    ).bind(await sha256Hex(code), note, now, expiresAt, c.get("authVersion")).run();
    if (created.meta.changes !== 1) return c.json({ error: "Session expired" }, 401);

    c.header("Cache-Control", "no-store");
    // The code rides in the fragment so it never reaches server or proxy logs.
    return c.json({
      id: created.meta.last_row_id,
      code,
      url: `${origin}/#invite=${code}`,
      note,
      expires_at: expiresAt,
    }, 201);
  });

  // Revoking only ever removes access, so an ordinary admin session is enough.
  r.delete("/invites/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isSafeInteger(id)) return c.json({ error: "Invalid id" }, 400);
    const revoked = await c.env.DB.prepare(
      "UPDATE invites SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ? AND used_at IS NULL"
    ).bind(Date.now(), id).run();
    if (revoked.meta.changes === 1) return c.json({ ok: true });
    const exists = await c.env.DB.prepare("SELECT 1 AS ok FROM invites WHERE id = ?").bind(id).first();
    return exists
      ? c.json({ error: "This invite has already been used" }, 409)
      : c.json({ error: "Invite not found" }, 404);
  });
}
