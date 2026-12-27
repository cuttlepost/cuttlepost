/**
 * Validation and identity rules for addresses users ask us to send mail to.
 */

import { normalizeDomain } from "../api/routes/admin/helpers";
import { hashDestination } from "./crypto";
import { getMainGlobalDomain } from "./settings";

const DOT_ATOM = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;

/**
 * Parse one bare address, lower-cased, or null. Deliberately narrower than RFC
 * 5321: no quoted local parts, comments, display names, address lists, IP
 * literals or non-ASCII, all of which are either header-injection surface or
 * undeliverable through SES.
 */
export function parseDestinationEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  // Only surrounding spaces are forgiven; a CR, LF or tab anywhere is refused.
  const email = input.replace(/^ +| +$/g, "").toLowerCase();
  if (email.length > 254) return null;
  const at = email.indexOf("@");
  if (at < 1 || at > 64) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!DOT_ATOM.test(local)) return null;
  if (normalizeDomain(domain) !== domain) return null;
  if (/\.[0-9]+$/.test(domain)) return null; // a numeric TLD is an IP address
  return email;
}

/**
 * The mailbox an address most likely delivers to, used only as a cap key so
 * `victim+1@`, `victim+2@` and Gmail dot variants share one allowance.
 */
export function mailboxOf(email: string): string {
  const at = email.lastIndexOf("@");
  let local = email.slice(0, at);
  let domain = email.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replaceAll(".", "");
  return `${local}@${domain}`;
}

/** Keyed hashes for an address as given and for its mailbox. */
export async function recipientHashes(email: string, key: string): Promise<{ exact: string; mailbox: string }> {
  const normalized = email.toLowerCase();
  const [exact, mailbox] = await Promise.all([
    hashDestination(normalized, key),
    hashDestination(mailboxOf(normalized), key),
  ]);
  return { exact, mailbox };
}

/**
 * True when mail to this address would come back to this deployment, which
 * would forward it to itself. Covers every alias domain, and any subdomain of
 * a domain whose subdomains users can claim. Subdomains of other alias domains
 * stay allowed: an operator may host real mailboxes there.
 */
export async function isDeploymentAddress(db: D1Database, env: unknown, email: string): Promise<boolean> {
  const domain = email.slice(email.lastIndexOf("@") + 1);
  if (domain === (await getMainGlobalDomain(db, env)).toLowerCase()) return true;
  const row = await db.prepare(
    "SELECT 1 AS n FROM domains WHERE LOWER(domain) = ?1 OR (is_global = 1 AND allow_subdomain_aliases = 1 " +
    "AND substr(?1, -(length(domain) + 1)) = '.' || LOWER(domain)) LIMIT 1"
  ).bind(domain).first<{ n: number }>();
  return !!row;
}
