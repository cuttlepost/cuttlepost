import { extractEmailAddress } from "./address";
import { utf8 } from "./bytes";
import { MailPermanentError, MailTransientError } from "./mail-errors";
import { parseMime, type Header } from "./mime";

// Same bound as SES: it must stay below mail.ts's five-minute send deadline.
const REQUEST_TIMEOUT_MS = 4 * 60_000;

// Cloudflare Email Service rejects the WHOLE message when one header is off its
// allowlist, so a third party's stray header would lose a forward. Everything
// optional is therefore filtered here first.
// https://developers.cloudflare.com/email-service/reference/headers/
const STRUCTURAL = new Set([
  "from", "to", "cc", "reply-to", "subject", "date", "message-id",
  "mime-version", "content-type", "content-transfer-encoding", "content-disposition",
]);
const ALLOWLISTED = new Set([
  "in-reply-to", "references", "thread-index", "thread-topic",
  "list-unsubscribe", "list-unsubscribe-post", "list-id", "list-archive", "list-help",
  "precedence", "auto-submitted", "content-language", "keywords", "comments", "organization",
  "importance", "priority", "sensitivity",
]);
const ENUM_VALUES: Record<string, string[]> = {
  precedence: ["bulk", "list", "junk"],
  importance: ["high", "normal", "low"],
  priority: ["normal", "non-urgent", "urgent"],
  sensitivity: ["personal", "private", "company-confidential"],
};
const MAX_NAME_BYTES = 100;
const MAX_VALUE_BYTES = 2048;
const MAX_NON_X_HEADERS = 20;
const MAX_TOTAL_BYTES = 16 * 1024;

const byteLength = (s: string) => utf8(s).length;

// Only angle-bracketed https/mailto URIs are accepted; keep the usable ones.
function cleanListUnsubscribe(value: string): string {
  return [...value.matchAll(/<\s*((?:https|mailto):[^<>\s]+)\s*>/gi)].map((m) => `<${m[1]}>`).join(", ");
}

// Long threads outgrow the value limit. Clients thread on the first and the
// most recent ids, so drop from the middle.
function trimReferences(value: string): string {
  const ids = value.match(/<[^<>\s]+>/g) ?? [];
  while (ids.length > 2 && byteLength(ids.join(" ")) > MAX_VALUE_BYTES) ids.splice(1, 1);
  return ids.join(" ");
}

function cleanOptionalValue(name: string, value: string): string {
  if (name === "list-unsubscribe") return cleanListUnsubscribe(value);
  if (name === "references") return trimReferences(value);
  const allowed = ENUM_VALUES[name];
  if (allowed) return allowed.includes(value.toLowerCase()) ? value.toLowerCase() : "";
  return value;
}

export function sanitizeHeaders(headers: Header[], senderDomain: string): Header[] {
  const seen = new Set<string>();
  const structural: Header[] = [];
  const optional: Header[] = [];
  for (const header of headers) {
    const name = header.name.toLowerCase();
    if (seen.has(name)) continue;
    if (STRUCTURAL.has(name)) {
      const value = header.value.replace(/[\x00-\x1f\x7f]+/g, " ").trim();
      if (!value) continue;
      seen.add(name);
      structural.push({ name: header.name, value });
      continue;
    }
    if (!ALLOWLISTED.has(name) && !/^x-[a-z0-9_-]+$/.test(name)) continue;
    if (byteLength(name) > MAX_NAME_BYTES || /[\x00-\x08\x0a-\x1f\x7f]/.test(header.value)) continue;
    const value = cleanOptionalValue(name, header.value.trim());
    if (!value || byteLength(value) > MAX_VALUE_BYTES) continue;
    seen.add(name);
    optional.push({ name: header.name, value });
  }

  // One-click needs an HTTPS target and this exact value, or the send fails.
  const httpsUnsubscribe = optional.some((h) => h.name.toLowerCase() === "list-unsubscribe" && /<https:/i.test(h.value));
  const candidates = optional.filter((h) =>
    h.name.toLowerCase() !== "list-unsubscribe-post" || (httpsUnsubscribe && h.value === "List-Unsubscribe=One-Click"));

  // Spend the budget on headers with meaning before a sender's tracking X-*.
  const rank = (h: Header) => /^x-(hidemyemail-|spam-flag$)/i.test(h.name) ? 0 : /^x-/i.test(h.name) ? 2 : 1;
  const kept = new Set<Header>();
  let nonX = 0;
  let total = 0;
  for (const h of [...candidates].sort((a, b) => rank(a) - rank(b))) {
    const size = byteLength(h.name) + byteLength(h.value);
    const isX = /^x-/i.test(h.name);
    if (total + size > MAX_TOTAL_BYTES || (!isX && nonX >= MAX_NON_X_HEADERS)) continue;
    total += size;
    if (!isX) nonX++;
    kept.add(h);
  }

  // The binding refuses raw messages without a Message-ID (it issues its own).
  if (!seen.has("message-id")) structural.push({ name: "Message-ID", value: `<${crypto.randomUUID()}@${senderDomain}>` });
  return [...structural, ...candidates.filter((h) => kept.has(h))];
}

// parseMime unfolds, so a long To/References could exceed RFC 5322's 998-octet
// line. Fold only those, at existing whitespace.
function serializeHeader({ name, value }: Header): string {
  const line = `${name}: ${value}`;
  if (line.length <= 300) return line;
  let out = "";
  let current = "";
  for (const word of line.split(" ")) {
    if (current && current.length + word.length > 200 && current !== `${name}:`) {
      out += `${current}\r\n `;
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  return out + current;
}

export function prepareRawMessage(raw: Uint8Array, senderDomain: string): { head: Uint8Array; body: Uint8Array } {
  const mime = parseMime(raw, "utf-8");
  const head = sanitizeHeaders(mime.headers, senderDomain).map(serializeHeader).join("\r\n") + "\r\n\r\n";
  return { head: utf8(head), body: mime.body };
}

const PERMANENT_CODES = new Set([
  "E_VALIDATION_ERROR", "E_FIELD_MISSING", "E_TOO_MANY_RECIPIENTS", "E_TOO_MANY_ATTACHMENTS",
  "E_RECIPIENT_NOT_ALLOWED", "E_RECIPIENT_PLAN_RESTRICTED", "E_RECIPIENT_SUPPRESSED",
  "E_CONTENT_TOO_LARGE",
]);

/**
 * Everything not known to condemn this particular message is transient: rate
 * and daily limits, outages, an unverified or not-yet-ready sending domain, a
 * suspended account, an unspecific E_DELIVERY_FAILED, unknown errors. The mail
 * then waits at the sending server while the cause is fixed, instead of
 * bouncing. The worst case is a later bounce, never a lost message.
 */
export function classifySendError(error: unknown): MailTransientError | MailPermanentError {
  const code = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "";
  const detail = `Cloudflare Email ${code || (error instanceof Error ? error.name : "error")}`;
  // The provider's text may quote the recipient, and callers persist this
  // message in `events`, so it only goes out with addresses redacted.
  const text = String((error as { message?: unknown })?.message ?? error).replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, "[address]").slice(0, 300);
  const permanent = PERMANENT_CODES.has(code) || /^E_HEADERS?_/.test(code);
  return permanent ? new MailPermanentError(`${detail}: ${text}`) : new MailTransientError(`${detail}: ${text}`);
}

export async function sendViaCloudflare(
  binding: SendEmail,
  message: { from: string; to: string; raw: Uint8Array },
  options: { timeoutMs?: number } = {},
): Promise<string> {
  const { EmailMessage } = await import("cloudflare:email");
  // EmailMessage takes bare envelope addresses; callers pass a From header value.
  const from = extractEmailAddress(message.from);
  const { head, body } = prepareRawMessage(message.raw, from.slice(from.lastIndexOf("@") + 1));

  // Stream head + the original body bytes rather than joining a third copy of
  // a message that may be 25 MiB inside a 128 MiB isolate.
  const { readable, writable } = new FixedLengthStream(head.length + body.length);
  const pump = (async () => {
    const writer = writable.getWriter();
    await writer.write(head);
    if (body.length) await writer.write(body);
    await writer.close();
  })();
  pump.catch(() => {}); // a refused send cancels the stream; send() reports why

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      binding.send(new EmailMessage(from, message.to, readable)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new MailTransientError("Cloudflare Email: request timed out")), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
      }),
    ]);
    return result.messageId;
  } catch (error) {
    if (error instanceof MailTransientError) throw error;
    throw classifySendError(error);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
