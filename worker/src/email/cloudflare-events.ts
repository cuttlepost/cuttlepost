import type { Env } from "../types";
import { processFeedback } from "../api/routes/ses-webhook";
import * as q from "../db/queries";

// https://developers.cloudflare.com/email-service/reference/event-subscriptions/
export interface CloudflareEmailEvent {
  type: string;
  source?: { type?: string };
  payload?: { eventId?: string; sender?: string; recipient?: string; bounce?: { type?: string } };
}

const PREFIX = "cf.email.sending.message.";

// Map onto the SES notification shape so suppression rules stay in one place.
function toFeedback(event: CloudflareEmailEvent): { kind: string; msg: unknown } | null {
  // `source` is how abuse accounting finds the user whose alias sent the mail.
  const mail = { source: event.payload?.sender };
  const recipients = [{ emailAddress: event.payload?.recipient }];
  switch (event.type) {
    case `${PREFIX}bounced`:
      return { kind: "Bounce", msg: { mail, bounce: { bounceType: event.payload?.bounce?.type === "hard" ? "Permanent" : "Transient", bouncedRecipients: recipients } } };
    case `${PREFIX}complained`:
      return { kind: "Complaint", msg: { mail, complaint: { complainedRecipients: recipients } } };
    // Accepted by the API, dropped later (spam check, provider failure). There
    // is no other trace of this loss, so record it.
    case `${PREFIX}rejected`:
    case `${PREFIX}failed`:
      return { kind: event.type.slice(PREFIX.length), msg: {} };
    default:
      return null; // delivered, deferred
  }
}

export async function handleCloudflareEmailEvents(batch: MessageBatch<CloudflareEmailEvent>, env: Env): Promise<void> {
  for (const message of batch.messages) {
    const event = message.body;
    const eventId = event?.payload?.eventId;
    const feedback = event?.source?.type === "email.sending" && typeof event.type === "string" ? toFeedback(event) : null;
    if (!feedback || !eventId) {
      message.ack();
      continue;
    }
    try {
      // At-least-once delivery: the event id is the dedupe key.
      const id = `cfq:${eventId}`;
      const claim = await q.claimDelivery(env.DB, id, "notification", Date.now(), id);
      if (claim.status === "completed") message.ack();
      else if (claim.status !== "claimed") message.retry({ delaySeconds: 60 });
      else if (await processFeedback(env, { id, token: claim.token }, feedback.kind, feedback.msg, `cloudflare:${feedback.kind}`)) message.ack();
      else message.retry({ delaySeconds: 60 });
    } catch (error) {
      console.error("Cloudflare email event failed", eventId, String(error));
      message.retry({ delaySeconds: 60 });
    }
  }
}
