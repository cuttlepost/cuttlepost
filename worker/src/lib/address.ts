// Pull the bare "user@host" out of an RFC 5322 From header, or "" if there is none.
//
// SECURITY: quoted names and comments may contain "<", ">" and "@". Strip them and take the last
// <addr-spec>, so this agrees with the address SES used for its DMARC verdict.
export function extractEmailAddress(value: string): string {
  const stripped = value
    .replace(/"(?:\\.|[^"\\])*"/g, "")  // RFC 5322 quoted-string display-name
    .replace(/\([^()]*\)/g, "");         // RFC 5322 comment (non-nested)
  const matches = [...stripped.matchAll(/<\s*([^<>\s]+@[^<>\s]+)\s*>/g)];
  if (matches.length > 0) return matches[matches.length - 1]![1]!.trim();
  const bare = stripped.match(/[^\s<>"',;]+@[^\s<>"',;]+/);
  return bare ? bare[0].trim() : "";
}
