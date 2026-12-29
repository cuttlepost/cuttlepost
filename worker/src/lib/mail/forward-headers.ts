// Inbound headers that must not be forwarded, on either path. The first group makes the mail client answer
// an address the sender chose, straight from the real mailbox instead of the alias.
const ANSWER_TO = new Set([
  "disposition-notification-to", "disposition-notification-options",
  "return-receipt-to", "x-confirm-reading-to", "generate-delivery-report",
  "errors-to", "mail-reply-to", "mail-followup-to", "resent-reply-to",
]);

// Mail services read these from a raw message as commands: extra recipients,
// routing, tracking, tags or dedup keys. A sender must not be able to set them.
const COMMANDS = new Set(["resend-idempotency-key", "x-smtpapi"]);
// Our own headers from before the rename are only ever read, so a sender could forge them.
const COMMAND_PREFIXES = ["x-ses-", "x-mc-", "x-mailgun-", "x-hidemyemail-"];

/** True when an inbound header must be dropped. */
export function isUnsafeForwardHeader(name: string): boolean {
  const key = name.toLowerCase();
  return ANSWER_TO.has(key) || COMMANDS.has(key) || COMMAND_PREFIXES.some((prefix) => key.startsWith(prefix));
}
