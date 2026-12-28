import { Hono } from "hono";
import type { AppEnv } from "../app";
import { processClaimedDelivery } from "../../email/ingest";
import { fetchS3Object } from "../../lib/s3";
import { getEnvWithOverride } from "../../lib/settings";
import { getNumericSetting } from "../../lib/settings";
import { readSnsJson, verifySnsMessage } from "../../lib/sns";
import { BodyTooLargeError } from "../../lib/bytes";
import * as q from "../../db/queries";

export function sesInboundRoutes() {
  const r = new Hono<AppEnv>();

  r.post("/ses/inbound", async (c) => {
    const parsedBody = await readSnsJson(c.req.raw);
    if (parsedBody.tooLarge) return c.json({ error: "Body too large" }, 413);
    const body = parsedBody.body as any;
    if (!body) return c.json({ error: "Bad body" }, 400);

    const sesRegion = await getEnvWithOverride(c.env.DB, c.env, "ses_region");
    const verified = await verifySnsMessage(body, {
      region: sesRegion,
      fetchCert: (c.env as any).__snsCertFetch ?? fetch,
    });
    if (!verified.ok) return c.json({ error: "Invalid sns signature" }, 401);

    // Guard: only accept the configured inbound SNS topic.
    const snsInboundTopic = await getEnvWithOverride(c.env.DB, c.env, "sns_inbound_topic_arn");
    if (!snsInboundTopic) return c.json({ error: "Missing SNS_INBOUND_TOPIC_ARN configuration" }, 500);
    if (body.TopicArn !== snsInboundTopic) {
      return c.json({ error: "Forbidden topic" }, 403);
    }

    // SNS subscription handshake — log URL for manual confirmation
    if (body.Type === "SubscriptionConfirmation") {
      const subscribeUrl = body.SubscribeURL;
      if (typeof subscribeUrl !== "string" || !/^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com\//i.test(subscribeUrl)) {
        return c.json({ error: "Invalid subscribe url" }, 400);
      }
      const safeUrl = new URL(subscribeUrl);
      console.log("SNS inbound subscription auto-confirming", `${safeUrl.origin}${safeUrl.pathname}`);
      
      // Auto-confirm the subscription so you don't have to check logs
      const confirmFetch: typeof fetch = (c.env as any).__snsConfirmFetch ?? fetch;
      try {
        c.executionCtx.waitUntil(confirmFetch(subscribeUrl).catch(err => console.error("Auto-confirm failed:", err)));
      } catch (e) {
        // Fallback for tests or environments without executionCtx
        void confirmFetch(subscribeUrl).catch(err => console.error("Auto-confirm failed:", err));
      }
      
      return c.json({ ok: true });
    }

    if (body.Type !== "Notification") return c.json({ ok: true });

    let msg: any;
    try {
      msg = JSON.parse(body.Message);
    } catch {
      return c.json({ error: "Invalid Message JSON" }, 400);
    }

    // Only process inbound email receipts; ignore bounce/complaint/etc
    if (msg.notificationType !== "Received") return c.json({ ok: true });

    const recipients = uniqueRecipients(msg.receipt?.recipients);
    const from: string | undefined = msg.mail?.source;
    const messageId: string | undefined = msg.mail?.messageId;
    if (!recipients.length || !from || !messageId) {
      return c.json({ error: "Missing required fields" }, 400);
    }

    // SES receipt verdicts — spf/dmarc gate reverse-alias replies (anti-spoof);
    // spam/virus gate inbound forwards (sender-reputation protection).
    const auth = {
      spf: msg.receipt?.spfVerdict?.status as string | undefined,
      dmarc: msg.receipt?.dmarcVerdict?.status as string | undefined,
      spam: msg.receipt?.spamVerdict?.status as string | undefined,
      virus: msg.receipt?.virusVerdict?.status as string | undefined,
    };

    // Fetch full raw MIME from S3 (supports emails of any size, no SNS 256KB truncation risk)
    const sesAccessKeyId = await getEnvWithOverride(c.env.DB, c.env, "ses_access_key_id");
    const sesSecretAccessKey = await getEnvWithOverride(c.env.DB, c.env, "ses_secret_access_key");
    const s3InboundBucket = await getEnvWithOverride(c.env.DB, c.env, "s3_inbound_bucket");
    
    const creds = {
      accessKeyId: sesAccessKeyId,
      secretAccessKey: sesSecretAccessKey,
      region: sesRegion,
    };
    const s3Fetch = (c.env as any).__s3Fetch ?? fetchS3Object;
    let raw: Uint8Array | "too_large" | undefined;

    // SES sends one notification per message, listing every recipient it
    // accepted. Each one has its own delivery claim and quota reservation, so a
    // failure is retried without repeating the recipients that already worked.
    let failure: { error: string; status: 500 | 503 } | null = null;
    for (const [index, to] of recipients.entries()) {
      // The SES message identity survives SNS republishing under a new MessageId.
      // Use it for the delivery and quota reservation so accepted sends can resume
      // bookkeeping without rekeying related durable rows.
      const deliveryId = index === 0 ? `ses:${messageId}` : `ses:${messageId}:${index}`;
      const claim = await q.claimDelivery(c.env.DB, deliveryId, "inbound", Date.now(), deliveryId);
      if (claim.status !== "claimed") {
        if (claim.status !== "completed") failure ??= { error: "Already processing", status: 503 };
        continue;
      }

      if (raw === undefined) {
        try {
          const maxInboundBytes = await getNumericSetting(c.env.DB, "max_inbound_bytes");
          raw = (await s3Fetch(creds, s3InboundBucket, messageId, undefined, maxInboundBytes)) as Uint8Array;
        } catch (err) {
          if (!(err instanceof BodyTooLargeError)) {
            await q.releaseDelivery(c.env.DB, deliveryId, claim.token);
            console.error("S3 fetch failed for", messageId, String(err));
            return c.json({ error: "S3 unavailable" }, 500); // 5xx → SNS retries for up to 23 days
          }
          raw = "too_large";
        }
      }

      if (raw === "too_large") {
        if (!(await q.completeDelivery(c.env.DB, deliveryId, claim.token, Date.now()))) failure ??= { error: "Delivery lease lost", status: 503 };
        continue;
      }
      try {
        const outcome = await processClaimedDelivery(toMessage(from, to, raw), c.env, auth, { id: deliveryId, token: claim.token });
        if (outcome === "lease_lost") failure ??= { error: "Delivery lease lost", status: 503 };
      } catch (err) {
        console.error("routeEmail failed for", messageId, String(err));
        failure ??= { error: "Processing failed", status: 500 }; // 5xx → SNS retries
      }
    }

    return failure ? c.json({ error: failure.error }, failure.status) : c.json({ ok: true });
  });

  return r;
}

function uniqueRecipients(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.filter((v): v is string => {
    if (typeof v !== "string" || !v || seen.has(v.toLowerCase())) return false;
    seen.add(v.toLowerCase());
    return true;
  });
}

// Wrap bytes in a minimal ForwardableEmailMessage for the mail handlers. They
// only use to, from, rawSize and raw; the rest are stubs.
function toMessage(from: string, to: string, raw: Uint8Array): ForwardableEmailMessage {
  return {
    to,
    from,
    rawSize: raw.length,
    raw: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(raw);
        controller.close();
      },
    }),
    headers: new Headers(),
    setReject: (_code: number, _reason: string) => {},
    forward: async (_addr: string) => {},
    reply: async (_body: Uint8Array) => {},
  } as unknown as ForwardableEmailMessage;
}
