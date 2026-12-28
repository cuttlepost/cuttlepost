import type { Header, Mime } from "./mime";

// Headers an outbound reply may carry over. An allowlist, because nobody can enumerate what mail clients
// and relays add. Cc and Bcc are left out: only the reverse-alias correspondent receives the reply.
const COPIED = new Set([
  "subject", "date", "mime-version",
  "content-type", "content-transfer-encoding", "content-disposition",
  "content-description", "content-id", "content-language",
  // Keeps out-of-office replies recognisable, so autoresponders do not loop.
  "auto-submitted",
]);
const THREADING = new Set(["in-reply-to", "references"]);

const domainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1).toLowerCase();

/**
 * Reduce a reply to the headers that are safe to show its recipient. Threading ids are kept only under a
 * domain the correspondent also uses; they never saw the others, because replies get a new Message-ID.
 */
export function privateReplyHeaders(mime: Mime, owners: Iterable<string>, externalSender: string): Mime {
  const addresses = [...owners].map((o) => o.toLowerCase()).filter((o) => o.includes("@"));
  const privateDomains = new Set(addresses.map(domainOf));
  privateDomains.delete(domainOf(externalSender));
  const identifiesOwner = (id: string) =>
    privateDomains.has(domainOf(id.slice(1, -1))) || addresses.some((a) => id.includes(a));

  const seen = new Set<string>();
  const headers: Header[] = [];
  for (const header of mime.headers) {
    const { name, value } = header;
    const key = name.toLowerCase();
    if (seen.has(key)) continue; // all of these are single-valued (RFC 5322 §3.6)
    if (COPIED.has(key)) {
      headers.push(header);
      seen.add(key);
    } else if (THREADING.has(key)) {
      const ids = (value.match(/<[^<>\s]+>/g) ?? []).filter((id) => !identifiesOwner(id.toLowerCase()));
      if (ids.length) headers.push({ name, value: ids.join(" ") });
      seen.add(key);
    }
  }
  return { headers, body: mime.body };
}
