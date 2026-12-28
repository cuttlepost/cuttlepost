import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import * as openpgp from "openpgp";
import PostalMime, { decodeWords } from "postal-mime";
import { createApp } from "../src/api/app";
import * as q from "../src/db/queries";
import { handleInbound } from "../src/email/inbound";
import { signFreshAuth, signSession } from "../src/lib/auth/auth";
import { utf8 } from "../src/lib/bytes";
import { encryptDestination, hashDestination } from "../src/lib/crypto";
import { getHeader, parseMime } from "../src/lib/mail/mime";
import { openPgpKey, readPublicKey, sealPgpKey } from "../src/lib/mail/pgp";
import { resetDb } from "./helpers";

const DB = () => env.DB as D1Database;
const ALIAS = "shop@hidemyemail.dev";
const INBOX = "real@me.com";
const secret = () => (env as any).DESTINATION_ENCRYPTION_KEY as string;
const DAY = 86_400_000;

let publicKey: string;
let privateKey: string;
let revokedKey: string;
let expiringKey: { publicKey: string; privateKey: string };
beforeAll(async () => {
  const userIDs = [{ name: "Sam", email: INBOX }];
  const made = await openpgp.generateKey({ userIDs });
  ({ publicKey, privateKey } = made);
  revokedKey = (await openpgp.revokeKey({ key: await openpgp.readKey({ armoredKey: publicKey }), revocationCertificate: made.revocationCertificate })).publicKey;
  // Made ten days ago and valid for five.
  expiringKey = await openpgp.generateKey({ userIDs, date: new Date(Date.now() - 10 * DAY), keyExpirationTime: 5 * 86_400 });
});

let id: number;
beforeEach(async () => {
  await resetDb(DB());
  await DB().prepare("DELETE FROM destinations").run();
  await q.createDomain(DB(), "hidemyemail.dev", INBOX);
  await q.autoCreateAlias(DB(), 1, "shop", ALIAS);
  const row = await DB().prepare(
    "INSERT INTO destinations (user_id, email, email_hash, token, verified_at, created_at, is_default) VALUES (1, ?, ?, 't', 1, 1, 1) RETURNING id",
  ).bind(await encryptDestination(INBOX, secret()), await hashDestination(INBOX, secret())).first<{ id: number }>();
  id = row!.id;
});

const useKey = async (armored: string, now?: number) =>
  DB().prepare("UPDATE destinations SET pgp_key = ? WHERE id = ?").bind(await sealPgpKey(await readPublicKey(armored, now), secret()), id).run();

async function forward(raw: string) {
  const sent: { rawBase64: string }[] = [];
  const message = { from: "alice@store.com", to: ALIAS, headers: new Headers(), raw: new Response(raw).body!, rawSize: raw.length,
    setReject: vi.fn(), forward: vi.fn(), reply: vi.fn() } as unknown as ForwardableEmailMessage;
  await handleInbound(message, { ...env, SES_ACCESS_KEY_ID: "A", SES_SECRET_ACCESS_KEY: "s", SES_REGION: "us-east-1",
    __sesSend: async (_c: unknown, m: any) => { sent.push(m); return "mid"; } } as any);
  return sent.map((m) => atob(m.rawBase64));
}

async function decrypt(wire: string, armoredKey = privateKey) {
  const armored = /-----BEGIN PGP MESSAGE-----[\s\S]+?-----END PGP MESSAGE-----/.exec(wire)![0];
  const { data } = await openpgp.decrypt({
    message: await openpgp.readMessage({ armoredMessage: armored }),
    decryptionKeys: await openpgp.readPrivateKey({ armoredKey }), format: "binary",
  });
  return PostalMime.parse(data as Uint8Array<ArrayBuffer>);
}

const MAIL = [
  "From: Alice <alice@store.com>", `To: ${ALIAS}`, "Subject: Your order", "Message-ID: <1@store.com>", "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="b"', "",
  "--b", "Content-Type: text/plain; charset=utf-8", "", "Order caf\u00e9 secret-text", "",
  "--b", "Content-Type: application/pdf", 'Content-Disposition: attachment; filename="secret-name.pdf"', "Content-Transfer-Encoding: base64", "", btoa("secret-file"), "",
  "--b--", "",
].join("\r\n");

// Both forwarding paths: raw header rewrite ("off") and the full rebuild ("on").
describe.each(["off", "on"])("PGP forwarding with inline actions %s", (pref) => {
  beforeEach(async () => { await DB().prepare("UPDATE users SET inline_actions_pref=? WHERE id=1").bind(pref).run(); });

  test("body and attachments are readable only with the private key", async () => {
    await useKey(publicKey);
    const [wire] = await forward(MAIL);
    const mime = parseMime(utf8(wire!));
    expect(getHeader(mime, "Content-Type")).toMatch(/^multipart\/encrypted; protocol="application\/pgp-encrypted"; boundary=/);
    for (const name of ["content-type", "mime-version"]) expect(mime.headers.filter((h) => h.name.toLowerCase() === name)).toHaveLength(1);
    expect(wire).not.toMatch(/secret|text\/plain|application\/pdf|action\+/);
    expect(wire!.split("\r\n").every((line) => line.length < 998)).toBe(true);
    // Delivery and replies still work from the outside.
    expect(decodeWords(getHeader(mime, "Subject")!)).toBe("Your order");
    expect(getHeader(mime, "Reply-To")).toContain("shop+alice=store.com@hidemyemail.dev");

    const mail = await decrypt(wire!);
    expect(mail.text).toContain("Order caf\u00e9 secret-text");
    expect(mail.attachments.map((a) => [a.filename, new TextDecoder().decode(a.content as ArrayBuffer)])).toEqual([["secret-name.pdf", "secret-file"]]);
    if (pref === "on") expect(mail.text).toContain("action+");
  });

  test("a message without content headers is still readable after decryption", async () => {
    await useKey(publicKey);
    const [wire] = await forward(["From: alice@store.com", `To: ${ALIAS}`, "Subject: Hi", "", "just text", ""].join("\r\n"));
    expect((await decrypt(wire!)).text).toContain("just text");
  });

  test("mail the sender already encrypted is passed on untouched", async () => {
    await useKey(publicKey);
    const body = ["--e", "Content-Type: application/pgp-encrypted", "", "Version: 1", "", "--e", "Content-Type: application/octet-stream", "",
      "-----BEGIN PGP MESSAGE-----", "", "abcd", "-----END PGP MESSAGE-----", "--e--", ""].join("\r\n");
    const [wire] = await forward(["From: alice@store.com", `To: ${ALIAS}`, "Subject: Hi", "MIME-Version: 1.0",
      'Content-Type: multipart/encrypted; protocol="application/pgp-encrypted"; boundary="e"', "", body].join("\r\n"));
    expect(wire!.endsWith(`\r\n\r\n${body}`)).toBe(true);
  });

  test("an unusable stored key stops the mail instead of sending it readable", async () => {
    await DB().prepare("UPDATE destinations SET pgp_key = ? WHERE id = ?")
      .bind(await sealPgpKey({ armored: "broken", fingerprint: "X", addedAt: 1 }, secret()), id).run();
    expect(await forward(MAIL)).toEqual([]);
    expect(await DB().prepare("SELECT type, detail FROM events").first()).toEqual({ type: "reject", detail: "pgp_failed" });
  });

  test("a key that expired after it was added still encrypts", async () => {
    await useKey(expiringKey.publicKey, Date.now() - 9 * DAY);
    const [wire] = await forward(MAIL);
    expect((await decrypt(wire!, expiringKey.privateKey)).text).toContain("secret-text");
  });

  test("an alias on the default inbox uses that inbox's key", async () => {
    await DB().prepare("UPDATE aliases SET destination = ?").bind(await encryptDestination("global", secret())).run();
    await useKey(publicKey);
    const [wire] = await forward(MAIL);
    expect(wire).not.toContain("secret-text");
  });

  test("an inbox without a key gets mail as before", async () => {
    const [wire] = await forward(MAIL);
    expect(wire).not.toContain("BEGIN PGP");
    expect((await PostalMime.parse(utf8(wire!) as Uint8Array<ArrayBuffer>)).attachments).toHaveLength(1);
  });
});

describe("key management API", () => {
  let fresh: string;
  let stale: string;
  const appEnv = () => ({ ...env, SESSION_SECRET: "sek" }) as any;
  const call = (method: string, path: string, cookie: string, body?: unknown) => createApp().request(path, {
    method, headers: { cookie, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  }, appEnv());
  const put = (public_key: unknown, cookie = fresh, target = id) => call("PUT", `/api/destinations/${target}/pgp`, cookie, { public_key });
  const stored = () => DB().prepare("SELECT pgp_key FROM destinations WHERE id = ?").bind(id).first<string | null>("pgp_key");

  beforeEach(async () => {
    stale = `__Host-session=${await signSession("sek", 1, 3600)}`;
    fresh = `${stale}; __Host-fresh-auth=${await signFreshAuth("sek", 1, 600)}`;
  });

  test("a key can be added, is listed by fingerprint and can be removed", async () => {
    const fingerprint = (await openpgp.readKey({ armoredKey: publicKey })).getFingerprint().toUpperCase();
    const response = await put(publicKey);
    expect(await response.json()).toEqual({ ok: true, pgp_fingerprint: fingerprint });
    const [row] = await (await call("GET", "/api/destinations", stale)).json<any[]>();
    expect(row.pgp_fingerprint).toBe(fingerprint);
    expect(row).not.toHaveProperty("pgp_key");
    // The key names the inbox, so neither may be readable in the database.
    expect(await stored()).not.toMatch(/BEGIN PGP|fingerprint/);
    expect((await openPgpKey((await stored())!, secret())).armored).toContain("BEGIN PGP PUBLIC KEY");

    expect((await call("DELETE", `/api/destinations/${id}/pgp`, fresh)).status).toBe(200);
    expect(await stored()).toBeNull();
  });

  test("changing or removing a key needs fresh authentication", async () => {
    expect((await put(publicKey, stale)).status).toBe(401);
    expect(await stored()).toBeNull();
    await useKey(publicKey);
    expect((await call("DELETE", `/api/destinations/${id}/pgp`, stale)).status).toBe(401);
    expect(await stored()).not.toBeNull();
  });

  test("another user's inbox cannot be changed", async () => {
    await DB().prepare("INSERT OR IGNORE INTO users (id, passphrase_hash, created_at) VALUES (77, 'h77', 1)").run();
    const other = (await DB().prepare("INSERT INTO destinations (user_id, email, email_hash, token, created_at) VALUES (77, 'x', 'x', 'o', 1) RETURNING id").first<{ id: number }>())!.id;
    expect((await put(publicKey, fresh, other)).status).toBe(404);
    expect((await call("DELETE", `/api/destinations/${other}/pgp`, fresh)).status).toBe(404);
  });

  test("keys that cannot protect mail are refused", async () => {
    const error = async (key: unknown) => { const r = await put(key); return [r.status, (await r.json<{ error: string }>()).error]; };
    expect(await error("hello")).toEqual([400, "Invalid PGP key"]);
    expect(await error(5)).toEqual([400, "Invalid PGP key"]);
    expect(await error(privateKey)).toEqual([400, "This is a private PGP key"]);
    expect(await error(privateKey.replaceAll("PRIVATE KEY", "PUBLIC KEY"))).toEqual([400, "This is a private PGP key"]);
    expect(await error(revokedKey)).toEqual([400, "This PGP key cannot be used for encryption"]);
    expect(await error(expiringKey.publicKey)).toEqual([400, "This PGP key cannot be used for encryption"]);
    expect(await stored()).toBeNull();
  });

  test("two keys at once are refused", async () => {
    const [a, b] = await Promise.all([publicKey, expiringKey.publicKey].map((armoredKey) => openpgp.readKey({ armoredKey })));
    const list = new openpgp.PacketList();
    list.push(...a!.toPacketList(), ...b!.toPacketList());
    const both = openpgp.armor(openpgp.enums.armor.publicKey, list.write());
    expect(await (await put(both)).json()).toEqual({ error: "Add one PGP key at a time" });
  });

  test("the data export includes the public key", async () => {
    await useKey(publicKey);
    const response = await call("GET", "/api/account/export", fresh);
    expect((await response.json<any>()).destinations[0].pgp_key).toContain("BEGIN PGP PUBLIC KEY");
  });
});
