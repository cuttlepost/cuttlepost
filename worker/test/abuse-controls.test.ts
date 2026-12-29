import { env } from "cloudflare:test";
import { Hono } from "hono";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import PostalMime from "postal-mime";
import { createApp } from "../src/api/app";
import worker from "../src/index";
import { hashPassword, signFreshAuth, signSession } from "../src/lib/auth/auth";
import { ipBucket, RegistrationLimitError, withRegistrationSlot } from "../src/lib/auth/auth-security";
import { encryptDestination, hashDestination } from "../src/lib/crypto";
import { mailboxOf, parseDestinationEmail } from "../src/lib/mail/email-address";
import { handleInbound } from "../src/email/inbound";
import { handleReply } from "../src/email/reply";
import * as q from "../src/db/queries";
import { utf8 } from "../src/lib/bytes";
import { resetDb } from "./helpers";
import { makeSignedSnsBody } from "./sns-signature";

const DB = () => env.DB as D1Database;
const KEY = () => (env as any).DESTINATION_ENCRYPTION_KEY as string;
const JSON_TYPE = { "Content-Type": "application/json" };
const PASS = (n: number | string) => `horse-staple-battery-correct-${n}`;
const NOTIFY_ARN = "arn:aws:sns:us-east-1:123:ses-notifs";

let testEnv: any;
let sent: any[];

beforeAll(async () => {
  const { saltHex, hashHex } = await hashPassword("hunter2");
  testEnv = {
    ...env, SESSION_SECRET: "sek", AUTH_PASSWORD_SALT: saltHex, AUTH_PASSWORD_HASH: hashHex,
    SES_ACCESS_KEY_ID: "akid", SES_SECRET_ACCESS_KEY: "secret", SES_REGION: "us-east-1",
    MAIN_GLOBAL_DOMAIN: "alias.example", SNS_ALLOWED_TOPIC_ARN: NOTIFY_ARN,
    __sesSend: async (_c: any, m: any) => { sent.push(m); return "mid"; },
  };
});

beforeEach(async () => {
  sent = [];
  await resetDb(DB());
  await DB().prepare("DELETE FROM destinations").run();
  await DB().prepare("DELETE FROM settings").run();
  await DB().prepare("DELETE FROM users WHERE id != 1").run();
  for (const id of [2, 3, 4]) {
    await DB().prepare("INSERT INTO users (id, passphrase_hash, created_at) VALUES (?, ?, 1)").bind(id, `user-${id}`).run();
  }
});

async function set(key: string, value: string | number) {
  await DB().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(key, String(value)).run();
}
async function as(userId: number, method: string, path: string, body?: unknown, extraEnv: object = {}) {
  const cookie = `__Host-session=${await signSession("sek", userId, 3600)}; __Host-fresh-auth=${await signFreshAuth("sek", userId, 600)}`;
  return createApp().request(path, {
    method, headers: { cookie, ...JSON_TYPE }, body: body === undefined ? undefined : JSON.stringify(body),
  }, { ...testEnv, ...extraEnv });
}
const add = (userId: number, email: unknown, extraEnv?: object) => as(userId, "POST", "/api/destinations", { email }, extraEnv);
const register = (n: number | string, ip: string) => createApp().request("/api/register", {
  method: "POST", headers: { ...JSON_TYPE, "cf-connecting-ip": ip }, body: JSON.stringify({ password: PASS(n) }),
}, testEnv);
const statuses = (responses: Response[]) => responses.map((r) => r.status).sort();
const userCount = async () => (await DB().prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>())!.n;
async function destination(userId: number, email: string, verifiedAt: number | null = null) {
  return (await DB().prepare(
    "INSERT INTO destinations (user_id, email, email_hash, token, verified_at, created_at) VALUES (?, ?, ?, ?, ?, 1) RETURNING id"
  ).bind(userId, await encryptDestination(email, KEY()), await hashDestination(email, KEY()), crypto.randomUUID(), verifiedAt)
    .first<{ id: number }>())!.id;
}

describe("registration caps", () => {
  beforeEach(() => set("registration_enabled", "true"));

  test("one IP cannot exceed its daily allowance, even concurrently", async () => {
    await set("registrations_per_ip_daily", 2);
    const before = await userCount();
    const responses = await Promise.all([1, 2, 3, 4, 5].map((n) => register(n, "203.0.113.1")));
    expect(statuses(responses)).toEqual([200, 200, 429, 429, 429]);
    expect(await userCount()).toBe(before + 2);
    expect((await register(6, "203.0.113.2")).status).toBe(200);
  });

  test("the deployment-wide allowance holds across IPs, and its refusals do not charge the IP", async () => {
    await set("registrations_global_daily", 1);
    const responses = await Promise.all([1, 2, 3].map((n) => register(n, `203.0.113.${n}`)));
    expect(statuses(responses)).toEqual([200, 429, 429]);
    const counters = await DB().prepare("SELECT key, n FROM usage_counters").all<{ key: string; n: number }>();
    expect(counters.results).toHaveLength(2); // the winner's IP and the total
    expect(counters.results.every((row) => row.n === 1)).toBe(true);
  });

  test("IPv6 addresses in one /64 share an allowance", async () => {
    await set("registrations_per_ip_daily", 1);
    expect((await register(1, "2001:db8:1:2::1")).status).toBe(200);
    expect((await register(2, "2001:db8:1:2:ffff::9")).status).toBe(429);
    expect((await register(3, "2001:db8:1:3::1")).status).toBe(200);
  });

  test("a failed registration hands its slot back", async () => {
    await set("registrations_per_ip_daily", 2);
    expect((await register(1, "203.0.113.1")).status).toBe(200);
    expect((await register(1, "203.0.113.1")).status).toBe(409);
    expect((await register(2, "203.0.113.1")).status).toBe(200);
    expect((await register(3, "203.0.113.1")).status).toBe(429);
  });

  test("a spent window reopens, and -1 disables the cap", async () => {
    await set("registrations_per_ip_daily", 1);
    expect((await register(1, "203.0.113.1")).status).toBe(200);
    expect((await register(2, "203.0.113.1")).status).toBe(429);
    await DB().prepare("UPDATE usage_counters SET reset_at = 1").run();
    expect((await register(2, "203.0.113.1")).status).toBe(200);
    await set("registrations_per_ip_daily", -1);
    expect((await register(3, "203.0.113.1")).status).toBe(200);
  });

  test("source IPs are not stored in the clear", async () => {
    await register(1, "203.0.113.77");
    const rows = await DB().prepare("SELECT key FROM usage_counters").all<{ key: string }>();
    expect(JSON.stringify(rows.results)).not.toContain("203.0.113.77");
  });

  // Invited sign-ups run inside the same slot, so these are the guarantees
  // that keep a one-use invite from being spent by a refused registration.
  test("a refused slot never runs the creation step; a null or throwing one is refunded", async () => {
    await set("registrations_global_daily", 1);
    const run = async (create: () => Promise<unknown>) => {
      const app = new Hono<any>();
      app.get("/", async (c) => {
        try { return c.json({ created: await withRegistrationSlot(c, create) }); }
        catch (error) { return c.json({ limited: error instanceof RegistrationLimitError }); }
      });
      return (await app.request("/", {}, testEnv)).json();
    };
    expect(await run(async () => null)).toEqual({ created: null });
    expect(await run(async () => { throw new Error("nope"); })).toEqual({ limited: false });
    expect(await run(async () => 7)).toEqual({ created: 7 });
    const create = vi.fn(async () => 8);
    expect(await run(create)).toEqual({ limited: true });
    expect(create).not.toHaveBeenCalled();
  });
});

test("ipBucket groups IPv6 by /64 and leaves other identities alone", () => {
  expect(ipBucket("203.0.113.1")).toBe("203.0.113.1");
  expect(ipBucket("::ffff:203.0.113.1")).toBe("203.0.113.1");
  expect(ipBucket("2001:DB8::1")).toBe("2001:db8:0:0::/64");
  expect(ipBucket("2001:0db8:0:0:1:2:3:4")).toBe("2001:db8:0:0::/64");
  expect(ipBucket("::1")).toBe("0:0:0:0::/64");
  expect(ipBucket("unknown")).toBe("unknown");
});

describe("claimCounters", () => {
  test("claims every counter or none", async () => {
    const claim = (a: number, b: number) => q.claimCounters(DB(), [{ key: "a", cap: a }, { key: "b", cap: b }], 1_000);
    expect(await claim(5, 1)).toHaveLength(2);
    expect(await claim(5, 1)).toBeNull();
    expect((await DB().prepare("SELECT n FROM usage_counters WHERE key = 'a'").first<{ n: number }>())?.n).toBe(1);
    expect(await claim(0, -1)).toBeNull();
  });

  test("releasing a claim from an earlier window does not refund the current one", async () => {
    const old = (await q.claimCounters(DB(), [{ key: "a", cap: 1 }], 0, 10))!;
    expect(await q.claimCounters(DB(), [{ key: "a", cap: 1 }], 50, 10)).toHaveLength(1);
    await q.releaseCounters(DB(), old);
    expect(await q.claimCounters(DB(), [{ key: "a", cap: 1 }], 55, 10)).toBeNull();
  });
});

describe("destination addresses", () => {
  test.each([
    "no-at", "a@b", "@example.com", "a@@example.com", "a@b@example.com", "a@example.com,b@example.com",
    "a@example.com;b@example.com", "a@example.com b@example.com", "a@example.com\r\nBcc: x@example.com",
    "a@example.com\n", "\ta@example.com", "Name <a@example.com>", "\"a b\"@example.com", ".a@example.com", "a..b@example.com",
    "a@[127.0.0.1]", "a@127.0.0.1", "a@-bad.com", "a@exa_mple.com", "ü@example.com",
    `${"a".repeat(65)}@example.com`, `a@${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.${"e".repeat(60)}.${"f".repeat(20)}.com`,
    42, null, ["a@example.com"], { a: 1 },
  ])("rejects %j", async (input) => {
    expect(parseDestinationEmail(input)).toBeNull();
    expect((await add(2, input)).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  test("accepts ordinary addresses, normalized", () => {
    expect(parseDestinationEmail(" First.Last+tag@Mail.Example.CO.UK ")).toBe("first.last+tag@mail.example.co.uk");
    expect(parseDestinationEmail("o'brien@xn--bcher-kva.example")).toBe("o'brien@xn--bcher-kva.example");
  });

  test("a non-object body is a 400, not a crash", async () => {
    expect((await as(2, "POST", "/api/destinations", null)).status).toBe(400);
  });

  test("refuses domains that would loop back into this deployment", async () => {
    await DB().prepare("INSERT INTO domains (user_id, is_global, domain, active, created_at, allow_subdomain_aliases) VALUES (1,1,'open.example',1,1,1),(1,1,'closed.example',1,1,0),(3,0,'mine.closed.example',1,1,0)").run();
    for (const domain of ["alias.example", "open.example", "any.open.example", "closed.example", "mine.closed.example", "OPEN.example"]) {
      expect((await add(2, `me@${domain}`)).status, domain).toBe(400);
    }
    // A real mailbox may live beside an alias domain; "notopen" only shares a suffix.
    for (const domain of ["mail.closed.example", "notopen.example"]) {
      expect((await add(2, `me@${domain}`)).status, domain).toBe(200);
    }
  });

  test("mailboxOf folds the variants that reach one inbox", () => {
    expect(mailboxOf("victim+1@example.com")).toBe("victim@example.com");
    expect(mailboxOf("vic.tim+x@googlemail.com")).toBe("victim@gmail.com");
    expect(mailboxOf("vic.tim@example.com")).toBe("vic.tim@example.com");
    expect(mailboxOf("+x@example.com")).toBe("+x@example.com");
  });
});

describe("destination and verification caps", () => {
  test("concurrent adds cannot exceed max_destinations_per_user, and refusals are refunded", async () => {
    await set("max_destinations_per_user", 2);
    const responses = await Promise.all([1, 2, 3, 4].map((n) => add(2, `box${n}@example.com`)));
    expect(statuses(responses)).toEqual([200, 200, 403, 403]);
    const rows = await DB().prepare("SELECT is_default FROM destinations WHERE user_id = 2").all<{ is_default: number }>();
    expect(rows.results.map((row) => row.is_default).sort()).toEqual([0, 1]);
    expect(sent).toHaveLength(2);
    expect((await DB().prepare("SELECT n FROM usage_counters WHERE key = 'verify:user:2'").first<{ n: number }>())?.n).toBe(2);
  });

  test("concurrent adds cannot exceed the per-user daily sends", async () => {
    await set("verification_sends_per_user_daily", 2);
    const responses = await Promise.all([1, 2, 3, 4].map((n) => add(2, `box${n}@example.com`)));
    expect(statuses(responses)).toEqual([200, 200, 429, 429]);
    expect(sent).toHaveLength(2);
    expect((await DB().prepare("SELECT COUNT(*) AS n FROM destinations").first<{ n: number }>())?.n).toBe(2);
    expect((await add(3, "box9@example.com")).status).toBe(200);
  });

  test("delete and re-add does not reset the allowance for one mailbox", async () => {
    await set("verification_sends_per_recipient_daily", 2);
    for (const expected of [200, 200, 429]) {
      expect((await add(2, "victim@example.com")).status).toBe(expected);
      await DB().prepare("DELETE FROM destinations").run();
    }
    expect((await add(2, "victim+tag@example.com")).status).toBe(429);
    expect(sent).toHaveLength(2);
  });

  test("resends draw on the same daily allowance", async () => {
    await set("verification_sends_per_user_daily", 1);
    const id = await destination(2, "box@example.com");
    expect((await as(2, "POST", `/api/destinations/${id}/resend`)).status).toBe(200);
    await DB().prepare("DELETE FROM rate_limits").run();
    expect((await as(2, "POST", `/api/destinations/${id}/resend`)).status).toBe(429);
    expect(sent).toHaveLength(1);
  });

  test("the recipient cap spans users concurrently and is invisible to them", async () => {
    await set("verification_sends_per_recipient_daily", 1);
    const responses = await Promise.all([2, 3, 4].map((id) => add(id, `victim+${id}@example.com`)));
    expect(statuses(responses)).toEqual([200, 200, 200]);
    expect(await Promise.all(responses.map((r) => r.text()))).toEqual(Array(3).fill('{"ok":true}'));
    expect(sent).toHaveLength(1);
    const listed = await Promise.all([2, 3, 4].map(async (id) => (await as(id, "GET", "/api/destinations")).json() as Promise<any[]>));
    const shape = (row: any) => ({ ...row, id: 0, email: "", created_at: 0 });
    expect(shape(listed[1]![0])).toEqual(shape(listed[0]![0]));
    expect(shape(listed[2]![0])).toEqual(shape(listed[0]![0]));
  });

  test("the operator account is exempt from every cap", async () => {
    for (const key of ["max_destinations_per_user", "verification_sends_per_user_daily", "verification_sends_per_recipient_daily"]) await set(key, 0);
    expect((await add(1, "admin@example.com")).status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  test("counters never hold a recipient in the clear", async () => {
    await add(2, "victim@example.com");
    const rows = await DB().prepare("SELECT key FROM usage_counters").all();
    expect(JSON.stringify(rows.results)).not.toContain("victim");
  });
});

describe("verification links", () => {
  const linkOf = async () => (await PostalMime.parse(Uint8Array.from(atob(sent.at(-1).rawBase64), (c) => c.charCodeAt(0)))).text!;

  test("use canonical APP_ORIGIN for adds and resends", async () => {
    const appEnv = { APP_ORIGIN: "https://app.alias.example" };
    await add(2, "box@example.com", appEnv);
    expect(await linkOf()).toContain("https://app.alias.example/api/verify?token=");
    const row = await DB().prepare("SELECT id FROM destinations").first<{ id: number }>();
    await as(2, "POST", `/api/destinations/${row!.id}/resend`, undefined, appEnv);
    expect(sent).toHaveLength(2);
    expect(await linkOf()).toContain("https://app.alias.example/api/verify?token=");
  });

  test.each([undefined, "", "not a url", "http://insecure.example"])("fall back to the request origin when APP_ORIGIN is %j", async (APP_ORIGIN) => {
    await add(2, "box@example.com", { APP_ORIGIN });
    expect(await linkOf()).toContain("http://localhost/api/verify?token=");
  });

  test("an export does not hand over the token of an unverified destination", async () => {
    await destination(2, "stranger@example.com");
    await destination(2, "mine@example.com", 5);
    const body = await (await as(2, "GET", "/api/account/export")).json() as any;
    const token = (email: string) => body.destinations.find((d: any) => d.email === email).token;
    expect(token("stranger@example.com")).toBeNull();
    expect(token("mine@example.com")).toEqual(expect.any(String));
  });
});

async function feedback(type: "Bounce" | "Complaint", recipient: string, source?: string) {
  const message = JSON.stringify({
    notificationType: type, mail: { messageId: crypto.randomUUID(), source },
    ...(type === "Bounce"
      ? { bounce: { bounceType: "Permanent", bouncedRecipients: [{ emailAddress: recipient }] } }
      : { complaint: { complainedRecipients: [{ emailAddress: recipient }] } }),
  });
  const signed = await makeSignedSnsBody({ topicArn: NOTIFY_ARN, message, region: "us-east-1" });
  const res = await createApp().request("/api/ses/notification", {
    method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(signed.body),
  }, { ...testEnv, __snsCertFetch: async () => new Response(signed.certPem) });
  expect(res.status).toBe(200);
}

describe("suppressed recipients", () => {
  test("a complaint blocks the mailbox for everyone, survives deletion, and only the admin sees it", async () => {
    await destination(2, "victim+a@example.com");
    await feedback("Complaint", "victim+a@example.com");
    await DB().prepare("DELETE FROM destinations").run();
    sent = [];

    for (const [user, email] of [[2, "victim+a@example.com"], [3, "victim+b@example.com"]] as const) {
      const res = await add(user, email);
      expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
      const [row] = await (await as(user, "GET", "/api/destinations")).json() as any[];
      expect(row).toMatchObject({ suppressed_at: null, suppression_reason: null });
      expect(row).not.toHaveProperty("verification_blocked_at");
    }
    expect(sent).toHaveLength(0);

    const list = await (await as(1, "GET", "/api/admin/suppressions")).json() as any;
    expect(list.suppressions.map((s: any) => s.user_id).sort()).toEqual([2, 3]);
    expect(list.suppressions[0]).toMatchObject({ suppression_class: "hard", suppression_reason: "recipient_suppressed" });

    const mine = list.suppressions.find((s: any) => s.user_id === 2).id;
    expect((await as(1, "POST", `/api/admin/suppressions/${mine}/clear`)).status).toBe(200);
    expect((await as(2, "POST", `/api/destinations/${mine}/resend`)).status).toBe(200);
    expect(sent.map((m) => m.to)).toEqual(["victim+a@example.com"]);
  });

  test("a hard bounce blocks that address only", async () => {
    await feedback("Bounce", "gone+a@example.com");
    await add(2, "gone+a@example.com");
    expect(sent).toHaveLength(0);
    await add(2, "gone+b@example.com");
    expect(sent.map((m) => m.to)).toEqual(["gone+b@example.com"]);
  });

  test("resend to the user's own hard-suppressed row says why", async () => {
    const id = await destination(2, "box@example.com");
    await feedback("Bounce", "box@example.com");
    sent = [];
    expect((await as(2, "POST", `/api/destinations/${id}/resend`)).status).toBe(403);
    expect(sent).toHaveLength(0);
  });
});

function message(from: string, to: string, raw: string) {
  return { from, to, headers: new Headers(), raw: new Response(raw).body!, rawSize: utf8(raw).length,
    setReject: vi.fn(), forward: vi.fn(), reply: vi.fn() } as unknown as ForwardableEmailMessage;
}
const inbound = (alias: string, from = "alice@store.com") =>
  handleInbound(message(from, `${alias}@alias.example`, `From: ${from}\r\nSubject: Hi\r\n\r\nhello\r\n`), testEnv);
const reply = (alias: string, owner: string) => handleReply(
  message(owner, `${alias}+alice=store.com@alias.example`, `From: ${owner}\r\nSubject: Re\r\n\r\nhi\r\n`), testEnv,
  { aliasLocal: alias, externalSender: "alice@store.com" }, { spf: "PASS", dmarc: "PASS" });
const rejects = async () => (await DB().prepare("SELECT detail FROM events WHERE type = 'reject'").all<{ detail: string }>()).results.map((r) => r.detail);

async function seedAliases() {
  await q.createDomain(DB(), "alias.example", "real@example.com");
  for (const [name, user] of [["two-a", 2], ["two-b", 2], ["three", 3], ["one-a", 1], ["one-b", 1]] as const) {
    const alias = await q.autoCreateAlias(DB(), 1, name, `${name}@alias.example`);
    await DB().prepare("UPDATE aliases SET user_id = ? WHERE id = ?").bind(user, alias!.id).run();
    await q.recordContact(DB(), alias!.id, "alice@store.com", 1);
  }
  await destination(2, "two@example.com", 1);
}

describe("per-user mail cap", () => {
  beforeEach(async () => { await seedAliases(); });

  test("concurrent forwards across a user's aliases contend for one allowance", async () => {
    await set("rate_limit_per_user", 1);
    await Promise.all([inbound("two-a"), inbound("two-b"), inbound("two-a", "bob@store.com")]);
    expect(sent).toHaveLength(1);
    expect(await rejects()).toEqual(["user_rate", "user_rate"]);
    await inbound("three");
    expect(sent).toHaveLength(2);
  });

  test("replies and forwards share the allowance, and hitting it does not mute the alias", async () => {
    await set("rate_limit_per_user", 1);
    await inbound("two-a");
    await reply("two-b", "two@example.com");
    expect(sent).toHaveLength(1);
    expect(await rejects()).toEqual(["user_rate"]);
    expect((await q.getAlias(DB(), "two-b@alias.example"))?.muted_until).toBeNull();
  });

  test("deleting the alias does not restore the allowance", async () => {
    await set("rate_limit_per_user", 1);
    await inbound("two-a");
    const alias = await q.getAlias(DB(), "two-a@alias.example");
    expect((await as(2, "DELETE", `/api/aliases/${alias!.id}`)).status).toBe(200);
    await inbound("two-b");
    expect(sent).toHaveLength(1);
  });

  test("the operator is exempt, and -1 disables the cap", async () => {
    await set("rate_limit_per_user", 0);
    await inbound("one-a"); await inbound("one-b"); await inbound("three");
    expect(sent).toHaveLength(2);
    await set("rate_limit_per_user", -1);
    await inbound("three");
    expect(sent).toHaveLength(3);
  });

  test("an accepted send whose bookkeeping has not finished still counts; a released one does not", async () => {
    const two = (await q.getAlias(DB(), "two-a@alias.example"))!.id;
    const now = Date.now();
    const reserve = (id: string) => q.reserveMailQuota(DB(), {
      id, token: id, kind: "forward", aliasId: two, recipient: "x@example.com", now,
      aliasCap: -1, globalCap: -1, distinctCap: -1, userId: 2, userCap: 1,
    });
    expect(await reserve("a")).toBe("reserved");
    expect(await reserve("b")).toBe("cap");
    await q.releaseMailQuota(DB(), "a", "a");
    expect(await reserve("b")).toBe("reserved");
    await q.startMailSend(DB(), "b", "b", now);
    await q.markMailQuotaAccepted(DB(), "b", "b");
    await DB().prepare("UPDATE mail_quota_reservations SET expires_at = 1").run();
    expect(await reserve("c")).toBe("cap");
    // Bookkeeping moves the unit from the reservation to the ledger exactly once.
    const finish = () => q.finishMailBookkeeping(DB(), { id: "b", token: "b", aliasId: two, kind: "forward", sender: "x@example.com", now });
    expect(await finish()).toBe(true);
    expect(await finish()).toBe(false);
    expect((await DB().prepare("SELECT SUM(n) AS n FROM user_mail_activity WHERE user_id = 2").first<{ n: number }>())?.n).toBe(1);
    expect(await reserve("c")).toBe("cap");
  });
});

describe("admin controls", () => {
  beforeEach(async () => { await seedAliases(); });

  test("the user list shows volume and feedback, attributed to the sending alias", async () => {
    await inbound("two-a");
    await reply("two-a", "two@example.com");
    // Reply recipients are strangers, not destinations: only the alias links them to a user.
    await feedback("Complaint", "alice@store.com", "\"Two\" <two-a@alias.example>");
    await feedback("Bounce", "two@example.com", "noreply@alias.example");
    await DB().prepare("DELETE FROM destinations").run();
    const { users } = await (await as(1, "GET", "/api/admin/users")).json() as any;
    expect(users.find((u: any) => u.id === 2)).toMatchObject({ forwards_24h: 1, replies_24h: 1, bounces_7d: 1, complaints_7d: 1, alias_count: 2 });
    expect(users.find((u: any) => u.id === 3)).toMatchObject({ forwards_24h: 0, replies_24h: 0, bounces_7d: 0, complaints_7d: 0 });
  });

  test("disabling a user stops login, API keys, forwards and replies", async () => {
    const created = await (await as(2, "POST", "/api/settings/api-keys", { name: "k" })).json() as any;
    const v1 = () => createApp().request("/api/v1/api-token-details", { headers: { Authorization: `Bearer ${created.token}` } }, testEnv);
    expect((await v1()).status).toBe(200);
    expect((await as(1, "PATCH", "/api/admin/users/2", { active: 0 })).status).toBe(200);
    expect((await as(2, "GET", "/api/destinations")).status).toBe(403);
    expect((await v1()).status).toBe(401);
    await inbound("two-a");
    await reply("two-a", "two@example.com");
    expect(sent).toHaveLength(0);
    expect(await rejects()).toEqual(["user_forwarding_disabled", "user_forwarding_disabled"]);
  });

  test("an explicit forwarding value wins, and unrelated edits leave it alone", async () => {
    const forwarding = async () => (await DB().prepare("SELECT forwarding FROM users WHERE id = 2").first<{ forwarding: number }>())!.forwarding;
    await as(1, "PATCH", "/api/admin/users/2", { active: 0, forwarding: 1 });
    expect(await forwarding()).toBe(1);
    await as(1, "PATCH", "/api/admin/users/2", { name: "x", active: 1 });
    expect(await forwarding()).toBe(1);
  });

  test("delete and restore does not turn admin-disabled email back on", async () => {
    await set("registration_enabled", "true");
    const { userId } = await (await register("restore", "203.0.113.1")).json() as any;
    await as(1, "PATCH", `/api/admin/users/${userId}`, { forwarding: 0 });
    const cycle = async () => {
      const row = await DB().prepare("SELECT auth_version FROM users WHERE id = ?").bind(userId).first<{ auth_version: number }>();
      const cookie = `__Host-session=${await signSession("sek", userId, 3600, row!.auth_version)}; __Host-fresh-auth=${await signFreshAuth("sek", userId, 600, row!.auth_version)}`;
      expect((await createApp().request("/api/account/delete", { method: "POST", headers: { cookie, ...JSON_TYPE }, body: JSON.stringify({ password: PASS("restore"), confirm: "DELETE" }) }, testEnv)).status).toBe(200);
      expect((await createApp().request("/api/restore", { method: "POST", headers: JSON_TYPE, body: JSON.stringify({ password: PASS("restore") }) }, testEnv)).status).toBe(200);
      return DB().prepare("SELECT active, forwarding FROM users WHERE id = ?").bind(userId).first();
    };
    expect(await cycle()).toEqual({ active: 1, forwarding: 0 });
    await as(1, "PATCH", `/api/admin/users/${userId}`, { forwarding: 1 });
    expect(await cycle()).toEqual({ active: 1, forwarding: 1 });
  });
});

describe("settings", () => {
  test("contact settings are validated and published on /api/config", async () => {
    const config = async () => (await createApp().request("/api/config", {}, testEnv)).json() as Promise<any>;
    expect(await config()).toMatchObject({ terms_url: "", privacy_url: "", contact_url: "", support_email: "" });
    const good = { terms_url: " https://alias.example/terms ", privacy_url: "https://alias.example/privacy?x=1", contact_url: "https://alias.example/contact/", support_email: "Help@Example.com" };
    expect((await as(1, "PATCH", "/api/admin/settings", good)).status).toBe(200);
    expect(await config()).toMatchObject({ terms_url: "https://alias.example/terms", privacy_url: "https://alias.example/privacy?x=1", contact_url: "https://alias.example/contact/", support_email: "help@example.com" });
    for (const bad of [
      { terms_url: "http://alias.example" }, { terms_url: "javascript:alert(1)" }, { privacy_url: "/privacy" },
      { privacy_url: "https://u:p@alias.example" }, { support_email: "nope" }, { support_email: 5 }, { contact_url: "http://alias.example" },
    ]) expect((await as(1, "PATCH", "/api/admin/settings", bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await as(1, "PATCH", "/api/admin/settings", { terms_url: "", privacy_url: "", contact_url: "", support_email: "" })).status).toBe(200);
    expect(await config()).toMatchObject({ terms_url: "", privacy_url: "", contact_url: "", support_email: "" });
  });

  test("caps accept whole numbers and -1 only", async () => {
    for (const value of ["-1", "0", "250"]) expect((await as(1, "PATCH", "/api/admin/settings", { rate_limit_per_user: value })).status).toBe(200);
    for (const value of ["", "-2", "5x", "1.5", "-"]) expect((await as(1, "PATCH", "/api/admin/settings", { registrations_per_ip_daily: value })).status, value).toBe(400);
  });
});

test("the scheduled job prunes expired counters and old activity only", async () => {
  const now = Date.now();
  await DB().prepare("INSERT INTO usage_counters (key, n, reset_at) VALUES ('old', 1, ?), ('live', 1, ?)").bind(now - 1, now + 60_000).run();
  await DB().prepare("INSERT INTO user_mail_activity (user_id, bucket, kind, n) VALUES (2, ?, 'forward', 1), (2, ?, 'reply', 1)")
    .bind(now - 9 * 86_400_000, now - 6 * 86_400_000).run();
  await worker.scheduled({} as any, testEnv, {} as any);
  expect((await DB().prepare("SELECT key FROM usage_counters").all()).results).toEqual([{ key: "live" }]);
  expect((await DB().prepare("SELECT kind FROM user_mail_activity").all()).results).toEqual([{ kind: "reply" }]);
});
