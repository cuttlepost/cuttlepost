import type { Env } from "../types";
import * as q from "../db/queries";
import { extractEmailAddress } from "../lib/mail/address";
import { BodyTooLargeError, streamToBytes, toHex, utf8 } from "../lib/bytes";
import { MailPermanentError } from "../lib/mail/mail-errors";
import { getHeader, parseMime, type Mime } from "../lib/mail/mime";
import { getNumericSetting } from "../lib/settings";
import { cloudflareReplyAuth } from "./cloudflare-auth";
import { processClaimedDelivery } from "./ingest";
import type { DeliveryContext } from "./router";

/**
 * Email Routing gives no message id, so a retry is recognised by a hash of the envelope, Message-ID,
 * Date, Subject and body. Transit headers differ between attempts, so they are left out.
 *
 * The body is included because senders control Message-ID. With neither Message-ID nor Date the key is
 * random: a retry may then duplicate the mail, but a distinct one is never dropped.
 */
export async function cloudflareDeliveryId(to: string, from: string, mime: Mime): Promise<string> {
  const messageId = getHeader(mime, "Message-ID");
  const date = getHeader(mime, "Date");
  if (!messageId && !date) return `cfr:${crypto.randomUUID()}`;
  const bodyHash = toHex(await crypto.subtle.digest("SHA-256", mime.body));
  const identity = JSON.stringify([to.toLowerCase(), from, messageId ?? "", date ?? "", getHeader(mime, "Subject") ?? "", bodyHash]);
  return `cfr:${toHex(await crypto.subtle.digest("SHA-256", utf8(identity)))}`;
}

/**
 * Email Routing entry point. The outcome is the SMTP answer the sending server gets:
 *  - return: 250. Forwarded, already handled, or silently dropped by policy.
 *  - throw: 4xx. A retry may fix it, and the sender keeps the message.
 *  - setReject: 5xx. It can never be delivered.
 */
export async function handleCloudflareEmail(message: ForwardableEmailMessage, env: Env): Promise<void> {
  const db = env.DB;
  const maxInboundBytes = await getNumericSetting(db, "max_inbound_bytes");
  let raw: Uint8Array;
  try {
    if (message.rawSize > maxInboundBytes) throw new BodyTooLargeError("rawSize");
    raw = await streamToBytes(message.raw, maxInboundBytes); // single-use stream
  } catch (err) {
    if (!(err instanceof BodyTooLargeError)) throw err;
    message.setReject("Message too large");
    return;
  }

  const mime = parseMime(raw);
  // Delivery reports use the null envelope sender. The pipeline needs an
  // address for rules, events and the reverse alias: use the header From.
  const from = message.from || extractEmailAddress(getHeader(mime, "From") ?? "");
  if (!from) {
    message.setReject("Missing sender");
    return;
  }

  const id = await cloudflareDeliveryId(message.to, message.from, mime);
  const claim = await q.claimDelivery(db, id, "inbound", Date.now(), id);
  if (claim.status === "completed") return;
  if (claim.status !== "claimed") throw new Error("Already processing");

  const buffered = {
    to: message.to,
    from,
    rawSize: raw.length,
    raw: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(raw); controller.close(); } }),
    headers: message.headers,
  } as unknown as ForwardableEmailMessage;
  const delivery: DeliveryContext = { id, token: claim.token };
  const outcome = await processClaimedDelivery(buffered, env, cloudflareReplyAuth(raw), delivery, { reportsFailure: true });
  if (outcome === "lease_lost") throw new Error("Delivery lease lost");
  if (outcome === "failed") {
    // Only a definite refusal is a bounce; an unexplained failure is retried.
    if (!(delivery.failure instanceof MailPermanentError)) throw new Error("Processing failed");
    // The provider's reason stays in the event log: it can name the destination.
    message.setReject("Message could not be delivered");
  }
}
