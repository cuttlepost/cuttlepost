import type { ReplyAuth } from "../types";
import { extractUnambiguousAddress } from "../lib/address";
import { parseMime } from "../lib/mime";

const AUTHSERV_ID = "mx.cloudflare.net";

type Token = { kind: "atom" | "quoted"; value: string } | { kind: "=" | ";" };

// RFC 8601 lexer: comments (nested) vanish and quoted strings become opaque
// values, so sender-controlled text inside either can never look like a result.
// Returns null on anything unterminated.
function tokenize(input: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "(") {
      let depth = 0;
      for (; i < input.length; i++) {
        if (input[i] === "\\") i++;
        else if (input[i] === "(") depth++;
        else if (input[i] === ")" && --depth === 0) break;
      }
      if (i >= input.length) return null;
      i++;
      continue;
    }
    if (ch === '"') {
      let value = "";
      for (i++; i < input.length && input[i] !== '"'; i++) {
        if (input[i] === "\\") i++;
        value += input[i] ?? "";
      }
      if (i >= input.length) return null;
      i++;
      tokens.push({ kind: "quoted", value });
      continue;
    }
    if (ch === "=" || ch === ";") { tokens.push({ kind: ch }); i++; continue; }
    const start = i;
    while (i < input.length && !/[\s()";=]/.test(input[i]!)) i++;
    if (i === start) return null; // stray ")"
    tokens.push({ kind: "atom", value: input.slice(start, i).toLowerCase() });
  }
  return tokens;
}

interface AuthResult { method: string; result: string; props: Map<string, string> }

function parseAuthenticationResults(value: string): { authservId: string; results: AuthResult[] } | null {
  const tokens = tokenize(value);
  if (!tokens) return null;
  const segments: Token[][] = [[]];
  for (const token of tokens) {
    if (token.kind === ";") segments.push([]);
    else segments[segments.length - 1]!.push(token);
  }
  const id = segments[0]![0];
  if (!id || id.kind !== "atom") return null;

  const results: AuthResult[] = [];
  for (const segment of segments.slice(1)) {
    // Every entry must be a run of name=value; the first pair is method=result.
    const pairs: [string, string][] = [];
    for (let i = 0; i < segment.length; i += 3) {
      const [name, eq, val] = [segment[i], segment[i + 1], segment[i + 2]];
      if (name?.kind !== "atom") return null;
      if (segment.length === 1 && name.value === "none") break;
      if (eq?.kind !== "=" || (val?.kind !== "atom" && val?.kind !== "quoted")) return null;
      pairs.push([name.value, val.value.toLowerCase()]);
    }
    const [first, ...rest] = pairs;
    if (first) results.push({ method: first[0].split("/")[0]!, result: first[1], props: new Map(rest) });
  }
  return { authservId: id.value, results };
}

/**
 * Turn the Authentication-Results header Cloudflare prepends into ReplyAuth.
 *
 * SECURITY: this decides who may send as an alias, and a sender may put any
 * Authentication-Results header in their own message. Cloudflare documents that
 * it checks SPF/DKIM/DMARC as the receiving MX and PREPENDS its header, so only
 * the first one, carrying Cloudflare's authserv-id, is evidence:
 * https://developers.cloudflare.com/email-service/api/route-emails/email-handler/#authentication-results
 * Later ones are never consulted. Whatever is missing, malformed, duplicated or
 * contradictory yields no verdict, and the reply gate treats that as a refusal.
 *
 * Only DMARC is reported. It authenticates the header From, which is what the
 * gate compares. An SPF pass can describe HELO or an unaligned envelope, so it
 * is deliberately not claimed. Cloudflare gives Workers no spam or malware
 * verdict: those stay undefined too.
 */
export function cloudflareReplyAuth(raw: Uint8Array): ReplyAuth {
  const mime = parseMime(raw);
  // A bare CR or NUL can make two parsers disagree on where a header ends.
  const headerLength = raw.length - mime.body.length;
  for (let i = 0; i < headerLength; i++) {
    if (raw[i] === 0 || (raw[i] === 13 && raw[i + 1] !== 10)) return {};
  }

  const named = (name: string) => mime.headers.filter((h) => h.name.toLowerCase() === name);
  const parsed = named("authentication-results").map((h) => parseAuthenticationResults(h.value));
  const first = parsed[0];
  if (!first || first.authservId !== AUTHSERV_ID) return {};
  // A second header claiming Cloudflare's name is a forgery attempt or a mail
  // that crossed Cloudflare twice. Neither is an owner writing a reply.
  if (named("authentication-results").slice(1).some((h) => h.value.toLowerCase().includes(AUTHSERV_ID))) return {};

  const fromHeaders = named("from");
  if (fromHeaders.length !== 1) return {};
  const from = extractUnambiguousAddress(fromHeaders[0]!.value).toLowerCase();
  if (!from) return {};

  const dmarc = first.results.filter((r) => r.method === "dmarc");
  if (dmarc.length !== 1) return {};
  const { result, props } = dmarc[0]!;
  const evaluated = props.get("header.from");
  if (evaluated !== undefined && evaluated.replace(/^.*@/, "") !== from.slice(from.lastIndexOf("@") + 1)) return {};
  return { dmarc: result.toUpperCase() };
}
