function stripQuotedAndComments(value: string): string {
  return value
    .replace(/"(?:\\.|[^"\\])*"/g, "")  // RFC 5322 quoted-string display-name
    .replace(/\([^()]*\)/g, "");         // RFC 5322 comment (non-nested)
}

// Pull the bare "user@host" out of an RFC 5322 From header, or "" if there is none.
//
// SECURITY: quoted names and comments may contain "<", ">" and "@". Strip them and take the last
// <addr-spec>, so this agrees with the address SES used for its DMARC verdict.
export function extractEmailAddress(value: string): string {
  if (value.length > 4096) return ""; // not a real From header; the patterns below are not linear
  const stripped = stripQuotedAndComments(value);
  const matches = [...stripped.matchAll(/<\s*([^<>\s]+@[^<>\s]+)\s*>/g)];
  if (matches.length > 0) return matches[matches.length - 1]![1]!.trim();
  const bare = stripped.match(/[^\s<>"',;]+@[^\s<>"',;]+/);
  return bare ? bare[0].trim() : "";
}

// Like extractEmailAddress, but "" unless the header holds exactly one address
// with nothing left over that two parsers could read differently.
export function extractUnambiguousAddress(value: string): string {
  if (value.length > 4096) return "";
  const stripped = stripQuotedAndComments(value);
  if (/["()\\]/.test(stripped)) return "";
  if ((stripped.match(/@/g) ?? []).length !== 1) return "";
  return extractEmailAddress(value);
}
