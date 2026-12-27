import type { Destination, Domain } from "../api";

const CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Same shape as the names the server generates on shared domains. Needed here
 * because the server only generates them where custom names are switched off.
 */
export function randomLocalPart(length = 8): string {
  const out: string[] = [];
  while (out.length < length) {
    // Reject 252–255 so every character is equally likely.
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < 252 && out.length < length) out.push(CHARS[byte % CHARS.length]);
    }
  }
  return out.join("");
}

/** Domains an alias can be created on right now. */
export function usableDomains(domains: Domain[]): Domain[] {
  return domains.filter(d => d.is_global === 0 || (d.active === 1 && d.verified_at !== null));
}

/** Shared domains blend in with everyone else's aliases, so prefer those. */
export function preferredDomain(domains: Domain[], mainGlobalDomain: string): Domain | undefined {
  return domains.find(d => d.is_global === 1 && d.domain === mainGlobalDomain)
    ?? domains.find(d => d.is_global === 1)
    ?? domains[0];
}

export function verifiedDefault(destinations: Destination[]): Destination | undefined {
  return destinations.find(d => d.is_default === 1 && d.verified_at !== null);
}

/** Where mail goes when an alias on this domain has no inbox of its own. */
export function domainFallbackInbox(domain: Domain | undefined, destinations: Destination[]): string | null {
  if (!domain) return null;
  if (domain.is_global === 1 || domain.default_destination === "global") {
    return verifiedDefault(destinations)?.email ?? null;
  }
  return domain.default_destination;
}

/** `someone@example.com` → `s•••@example.com` */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  return at < 1 ? "•••" : `${email[0]}•••${email.slice(at)}`;
}

/** Older rows stored seconds, newer ones milliseconds. */
export function formatDate(ts: number): string {
  return new Date(ts > 1e11 ? ts : ts * 1000).toLocaleDateString();
}
