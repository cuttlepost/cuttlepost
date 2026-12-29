import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppEnv } from "../app";
import { claimCounters, releaseCounters } from "../../db/abuse";
import { ipBucket, sourceIp } from "../../lib/auth/auth-security";
import { sha256Base64url } from "../../lib/auth/auth";
import { decryptDestination } from "../../lib/crypto";
import { parseDestinationEmail } from "../../lib/mail/email-address";
import { buildNotificationEmail } from "../../lib/mail/emails";
import { getMailOutbound } from "../../lib/mail/mail";
import { getMainGlobalDomain, getSetting } from "../../lib/settings";

const PER_IP_DAILY = 5;
const TOTAL_DAILY = 50;
const MIN_MESSAGE = 10;
const MAX_MESSAGE = 5000;

/** Origin of the page that holds the form, or null while `contact_url` is empty. */
export async function contactOrigin(db: D1Database): Promise<string | null> {
  const url = await getSetting(db, "contact_url");
  return url && URL.canParse(url) ? new URL(url).origin : null;
}

/**
 * Public contact form. It writes only to the operator's own verified inbox and never
 * reveals that address, so a caller cannot use it to mail anyone else.
 */
export function contactRoutes() {
  const r = new Hono<AppEnv>();

  r.post("/contact", bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.json({ error: "Message is too long" }, 413) }), async (c) => {
    const db = c.env.DB;
    if (!(await contactOrigin(db))) return c.json({ error: "Not found" }, 404);
    if ((c.req.header("Content-Type") ?? "").split(";", 1)[0]!.trim().toLowerCase() !== "application/json") {
      return c.json({ error: "Content-Type must be application/json" }, 415);
    }
    const body = await c.req.json<Record<string, unknown> | null>().catch(() => null);
    // People never see this field. Answer bots as if it worked.
    if (body?.website) return c.json({ ok: true });

    const email = parseDestinationEmail(body?.email);
    if (!email) return c.json({ error: "Enter a valid email address" }, 400);
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (message.length < MIN_MESSAGE) return c.json({ error: "Message is too short" }, 400);
    if (message.length > MAX_MESSAGE) return c.json({ error: "Message is too long" }, 413);

    const [inbox, domain, mail] = await Promise.all([
      db.prepare("SELECT email FROM destinations WHERE user_id = 1 AND is_default = 1 AND verified_at IS NOT NULL")
        .first<{ email: string }>(),
      getMainGlobalDomain(db, c.env),
      getMailOutbound(c.env),
    ]);
    if (!inbox || !domain || !mail.configured) return c.json({ error: "Contact form is not available" }, 503);

    const source = await sha256Base64url(`contact:${c.env.SESSION_SECRET}:${ipBucket(sourceIp(c))}`);
    const holds = await claimCounters(db, [
      { key: `contact:ip:${source}`, cap: PER_IP_DAILY },
      { key: "contact:all", cap: TOTAL_DAILY },
    ], Date.now());
    if (!holds) return c.json({ error: "Too many messages. Please try again tomorrow." }, 429);

    try {
      const to = await decryptDestination(inbox.email, c.env.DESTINATION_ENCRYPTION_KEY);
      const text = `From: ${email} (not verified)\n\n${message}\n\n` +
        "Replying to this email does not reach them. If you write to them from your own mailbox, they will see that address.";
      await mail.send({
        from: `HideMyEmail <noreply@${domain}>`,
        to,
        rawBase64: buildNotificationEmail(to, "Contact form message", "Contact form message", text, domain),
      });
    } catch (err) {
      await releaseCounters(db, holds).catch(() => {});
      console.error("Contact form send failed", err instanceof Error ? err.name : "unknown error");
      return c.json({ error: "Message could not be sent" }, 502);
    }
    return c.json({ ok: true });
  });

  return r;
}
