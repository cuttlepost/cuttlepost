import type { Env } from "../types";
import * as q from "../db/queries";
import { extractEmailAddress } from "../lib/address";
import { BodyTooLargeError, streamToBytes, toHex, utf8 } from "../lib/bytes";
import { MailPermanentError } from "../lib/mail-errors";
import { getHeader, parseMime, type Mime } from "../lib/mime";
import { getNumericSetting } from "../lib/settings";
import { cloudflareReplyAuth } from "./cloudflare-auth";
import { processClaimedDelivery } from "./ingest";
import type { DeliveryContext } from "./router";

/**
 * Email Routing gives no message id, and its retry is the sending server
 * replaying the SMTP transaction, so identity has to come from the message.
 *
 * Hash of: envelope recipient and sender, Message-ID, Date, Subject and the
 * body bytes.
 *  - Recipient: Cloudflare invokes the Worker once per envelope recipient.
 *  - Body: Message-ID is sender-controlled. Alone, a reused one would make us
 *    swallow a different message; with the body, only a true replay matches.
 *  - Not the whole raw message: Received and other transit headers differ
 *    between attempts, which would turn every retry into a duplicate.
 * With neither Message-ID nor Date, two distinct mails can be byte-identical.
 * Such a message gets a random key: a retry may duplicate it, but it is never
 * mistaken for an earlier one and dropped.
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
 * Email Routing entry point. The SMTP transaction is still open, so the outcome
 * of this function is the answer the sending server gets:
 *  - return     → 250. Forwarded, already handled, or dropped by policy
 *                 (disabled alias, block rule, rate limit). Same silence as the
 *                 SES path, and it does not reveal which aliases exist.
 *  - throw      → 4xx. Anything a retry may fix. The sender keeps the message.
 *  - setReject  → 5xx. It can never be delivered, so the sender must be told.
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
