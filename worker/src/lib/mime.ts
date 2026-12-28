import { concat, utf8 } from "./bytes";

/**
 * `raw` holds the original header bytes, one character per byte, folding
 * included. It is set only on headers taken unchanged from a message; anything
 * built with setHeader has none and is serialized from name and value.
 */
export interface Header { name: string; value: string; raw?: string; }
export interface Mime { headers: Header[]; body: Uint8Array; }

export const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

function findBodyStart(bytes: Uint8Array): { headerEnd: number; bodyStart: number } {
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) {
      return { headerEnd: i, bodyStart: i + 4 };
    }
  }
  for (let i = 0; i + 1 < bytes.length; i++) {
    if (bytes[i] === 10 && bytes[i + 1] === 10) return { headerEnd: i, bodyStart: i + 2 };
  }
  return { headerEnd: bytes.length, bodyStart: bytes.length };
}

function toBinaryString(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
}

function fromBinaryString(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// Headers should be ASCII, but raw UTF-8 is common and legacy 8-bit charsets
// still occur. Never fails: the worst case is a wrong accent in a value.
function decodeText(binary: string): string {
  if (!/[\x80-\xff]/.test(binary)) return binary;
  const bytes = fromBinaryString(binary);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function parseMime(bytes: Uint8Array): Mime {
  const { headerEnd, bodyStart } = findBodyStart(bytes);
  // Continuation lines belong to the line before them, also when that line was
  // not a usable header: they must not be glued onto an earlier one.
  const groups: string[][] = [];
  for (const line of toBinaryString(bytes.subarray(0, headerEnd)).split(/\r?\n/)) {
    if (line === "") continue;
    if ((line.startsWith(" ") || line.startsWith("\t")) && groups.length) groups[groups.length - 1]!.push(line);
    else groups.push([line]);
  }

  const headers: Header[] = [];
  for (const lines of groups) {
    const raw = lines.join("\r\n");
    // CR and NUL are illegal inside a line, and setHeader refuses CR.
    const [first, ...rest] = lines.map((line) => line.replace(/[\r\0]/g, " "));
    const idx = first!.indexOf(":");
    const name = first!.slice(0, Math.max(idx, 0)).trim();
    if (!HEADER_NAME.test(name)) continue;
    const value = decodeText([first!.slice(idx + 1).trim(), ...rest.map((line) => line.trim())].join(" "));
    const intact = raw.startsWith(`${name}:`) && !/\0|\r(?!\n)/.test(raw);
    headers.push(intact ? { name, value, raw } : { name, value });
  }
  return { headers, body: bytes.subarray(bodyStart) };
}

export function getHeader(m: Mime, name: string): string | undefined {
  const lower = name.toLowerCase();
  return m.headers.find((h) => h.name.toLowerCase() === lower)?.value;
}

export function setHeader(m: Mime, name: string, value: string): Mime {
  if (!HEADER_NAME.test(name)) throw new Error("Invalid header name");
  if (value.includes("\r") || value.includes("\n")) throw new Error("Invalid header value");
  const lower = name.toLowerCase();
  const kept = m.headers.filter((h) => h.name.toLowerCase() !== lower);
  return { headers: [...kept, { name, value }], body: m.body };
}

export function removeHeaders(m: Mime, names: string[]): Mime {
  const drop = new Set(names.map((n) => n.toLowerCase()));
  return { headers: m.headers.filter((h) => !drop.has(h.name.toLowerCase())), body: m.body };
}

export function serializeMime(m: Mime): Uint8Array {
  // raw is already one character per byte; bring the rest to the same form.
  const lines = m.headers.map((h) => h.raw ?? toBinaryString(utf8(`${h.name}: ${h.value}`)));
  return concat(fromBinaryString(`${lines.join("\r\n")}\r\n\r\n`), m.body);
}
