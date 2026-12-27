import { Hono } from "hono";
import type { AppEnv } from "../app";
import { isInviteRedeemable } from "../../lib/invites";
import { markFailedAttempt, rateLimitFailures } from "../../lib/auth-security";

/** Public invite endpoint. Redemption itself happens in POST /api/register. */
export function inviteRoutes() {
  const r = new Hono<AppEnv>();

  /**
   * POST /invite/check
   * Body: { code: string }
   * Lets the sign-up page greet a visitor or explain a dead link up front.
   * Says nothing about why a code is not valid, and dead codes are charged to
   * the same per-IP failure budget as failed logins.
   */
  r.post("/invite/check", async (c, next) => {
    if ((c.req.header("Content-Type") ?? "").split(";", 1)[0]!.trim().toLowerCase() !== "application/json") {
      return c.json({ error: "Content-Type must be application/json" }, 415);
    }
    await next();
  }, rateLimitFailures(), async (c) => {
    const body = await c.req.json<{ code?: unknown } | null>().catch(() => null);
    const valid = await isInviteRedeemable(c.env.DB, body?.code);
    if (!valid) markFailedAttempt(c);
    c.header("Cache-Control", "no-store");
    return c.json({ valid });
  });

  return r;
}
