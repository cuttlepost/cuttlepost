import { concat, utf8 } from "../bytes";
import { decryptDestination, encryptText } from "../crypto";
import { getHeader, serializeMime, type Header, type Mime } from "./mime";

/** `addedAt` is the moment the key was checked. Later sends use it, so a key that expires keeps working. */
export interface StoredPgpKey { armored: string; fingerprint: string; addedAt: number }

/** The key cannot be used. The message is short and safe to return from the API. */
export class PgpKeyError extends Error {}

// OpenPGP.js is large, so only requests that need it load it.
const load = () => import("openpgp");

/** Check a pasted public key and reduce it to what is stored. */
export async function readPublicKey(input: string, now = Date.now()): Promise<StoredPgpKey> {
  if (/-----BEGIN PGP PRIVATE KEY/.test(input)) throw new PgpKeyError("This is a private PGP key");
  const openpgp = await load();
  let keys;
  try {
    keys = await openpgp.readKeys({ armoredKeys: input.trim() });
  } catch {
    throw new PgpKeyError("Invalid PGP key");
  }
  if (keys.length !== 1) throw new PgpKeyError("Add one PGP key at a time");
  const key = keys[0]!;
  if (key.isPrivate()) throw new PgpKeyError("This is a private PGP key");
  try {
    // Also refuses expired, revoked and weak keys.
    await key.getEncryptionKey(undefined, new Date(now));
  } catch {
    throw new PgpKeyError("This PGP key cannot be used for encryption");
  }
  return { armored: key.armor(), fingerprint: key.getFingerprint().toUpperCase(), addedAt: now };
}

// A public key names its owner's address, so it is stored like one.
export const sealPgpKey = (key: StoredPgpKey, secret: string) => encryptText(JSON.stringify(key), secret);
export async function openPgpKey(sealed: string, secret: string): Promise<StoredPgpKey> {
  return JSON.parse(await decryptDestination(sealed, secret)) as StoredPgpKey;
}

export const isPgpEncrypted = (mime: Mime): boolean => {
  const type = getHeader(mime, "Content-Type") ?? "";
  return /^\s*multipart\/encrypted\s*(;|$)/i.test(type) && /protocol\s*=\s*"?application\/pgp-encrypted\b/i.test(type);
};

/**
 * Wrap a message as PGP/MIME (RFC 3156). Content headers move inside the encrypted part, and the others,
 * including Subject, stay readable because mail servers and inboxes need them.
 */
export async function encryptMime(mime: Mime, key: StoredPgpKey): Promise<Mime> {
  const openpgp = await load();
  const isContent = (h: Header) => /^content-/i.test(h.name);
  const inner = serializeMime({ headers: mime.headers.filter(isContent), body: mime.body });
  const armored = await openpgp.encrypt({
    message: await openpgp.createMessage({ binary: inner }),
    encryptionKeys: await openpgp.readKey({ armoredKey: key.armored }),
    date: new Date(key.addedAt),
  });
  const boundary = `pgp-${crypto.randomUUID()}`;
  const head = [
    "This is an OpenPGP/MIME encrypted message (RFC 4880 and 3156)",
    `--${boundary}`, "Content-Type: application/pgp-encrypted", "Content-Description: PGP/MIME version identification", "", "Version: 1", "",
    `--${boundary}`, 'Content-Type: application/octet-stream; name="encrypted.asc"', "Content-Description: OpenPGP encrypted message",
    'Content-Disposition: inline; filename="encrypted.asc"', "", "",
  ].join("\r\n");
  const outer = mime.headers.filter((h) => !isContent(h) && h.name.toLowerCase() !== "mime-version");
  return {
    headers: [...outer, { name: "MIME-Version", value: "1.0" },
      { name: "Content-Type", value: `multipart/encrypted; protocol="application/pgp-encrypted"; boundary="${boundary}"` }],
    body: concat(utf8(head), utf8(`${armored.trimEnd().replace(/\r?\n/g, "\r\n")}\r\n--${boundary}--\r\n`)),
  };
}
