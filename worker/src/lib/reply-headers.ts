import type { Header, Mime } from "./mime";

// The only top-level headers an outbound reply may carry over from the message
// the owner's mail client sent. This is an allowlist on purpose: receiving
// hops, relays and mail clients add identifying headers under names nobody can
// enumerate, so anything not needed to render or thread the reply is dropped.
//
// From, To and Message-ID are set by the caller. Cc and Bcc are left out
// deliberately: a reply is delivered to the reverse-alias correspondent only,
// so a Cc line would misreport who got the mail and disclose other addresses.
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
 * Reduce a reply to the headers that are safe to show its recipient.
 *
 * Mail clients often mint Message-IDs under the sender's own domain, so the
 * threading headers can name a private domain. Those ids are dropped. Nothing
 * is lost: the correspondent never saw them, because every reply goes out
 * under a Message-ID of ours. Ids under a domain the correspondent also uses
 * are kept, since they are probably the correspondent's own.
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
