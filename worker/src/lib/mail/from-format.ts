import { toBase64, utf8 } from "../bytes";

export function extractDisplayName(from: string): string {
  // Plain string steps, not one regex: this runs on untrusted input of any length.
  const lt = from.indexOf("<");
  if (lt < 0) return "";
  let name = from.slice(0, lt).trim();
  if (name.startsWith('"')) name = name.slice(1);
  if (name.endsWith('"')) name = name.slice(0, -1);
  return name.includes('"') ? "" : name.trim();
}

export function sanitizeDisplay(s: string): string {
  // Quotes and backslashes end or escape the quoted string; control and
  // direction-override characters disguise what a reader sees.
  return [...s.slice(0, 1000).replace(/["\\\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, "")].slice(0, 100).join("");
}

/** `"Name" <address>`, with a name outside ASCII as RFC 2047 encoded words. */
export function formatMailbox(name: string, address: string): string {
  const clean = sanitizeDisplay(name);
  if (/^[\x20-\x7e]*$/.test(clean)) return `"${clean}" <${address}>`;
  const words: string[] = [];
  let chunk = "";
  for (const ch of clean) {
    if (utf8(chunk + ch).length > 45) { words.push(chunk); chunk = ""; } // 75 characters per encoded word
    chunk += ch;
  }
  words.push(chunk);
  // SES refuses a sender longer than 320 characters: shorten the name, never the address.
  let encoded = "";
  for (const word of words.map((w) => `=?utf-8?B?${toBase64(utf8(w))}?= `)) {
    if (encoded.length + word.length + address.length + 2 > 320) break;
    encoded += word;
  }
  return `${encoded}<${address}>`;
}

export function buildForwardedFromDisplay(senderName: string, senderEmail: string, format: string): string {
  const safeName = senderName.replace(/@/g, " at ");
  const safeEmail = senderEmail.replace(/@/g, " at ");
  const name = safeName || safeEmail;

  switch (format) {
    case "name_address_parens_at":
      return safeName ? `${safeName} (${senderEmail})` : senderEmail;
    case "name_address_dash":
      return safeName ? `${safeName} - ${safeEmail}` : safeEmail;
    case "name_address_dash_at":
      return safeName ? `${safeName} - ${senderEmail}` : senderEmail;
    case "name_only":
      return name;
    case "address_only":
      return safeEmail;
    case "address_only_at":
      return senderEmail;
    case "via_hidemyemail":
      return `${name} via HideMyEmail`;
    case "name_address_parens":
    default:
      return safeName ? `${safeName} (${safeEmail})` : safeEmail;
  }
}
