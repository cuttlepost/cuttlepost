// Inbound headers that must not be forwarded, on either forwarding path.
//
// The first group asks the recipient's mail client (or its server) to answer an
// address of the sender's choosing. Such an answer leaves straight from the
// user's real mailbox instead of going through the alias.
const ANSWER_TO = new Set([
  "disposition-notification-to", "disposition-notification-options",
  "return-receipt-to", "x-confirm-reading-to", "generate-delivery-report",
  "errors-to", "mail-reply-to", "mail-followup-to", "resent-reply-to",
]);

/** True when an inbound header must be dropped. X-SES-* headers are commands to our own SES send call. */
export function isUnsafeForwardHeader(name: string): boolean {
  const key = name.toLowerCase();
  return ANSWER_TO.has(key) || key.startsWith("x-ses-");
}
