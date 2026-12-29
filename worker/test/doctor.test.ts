import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import { createApp } from "../src/api/app";
import { signSession } from "../src/lib/auth/auth";
import { encryptDestination } from "../src/lib/crypto";
import { DOCTOR_CHECKS, runDoctor, selectChecks, type DoctorCheck, type DoctorResult } from "../src/lib/doctor";
import { resetDb, useMailProvider } from "./helpers";

const db = env.DB as D1Database;
const REGION = "eu-west-1";
const BUCKET = "acme-inbound";
const INBOUND = `arn:aws:sns:${REGION}:123456789012:hme-inbound`;
const OUTBOUND = `arn:aws:sns:${REGION}:123456789012:hme-outbound`;
const SECRETS = {
  SESSION_SECRET: "5e55100000000000000000000000000000000000000000000000000000000000",
  ACTION_SECRET: "ac71000000000000000000000000000000000000000000000000000000000000",
  AUTH_PASSWORD_SALT: "5a17000000000000000000000000beef",
  AUTH_PASSWORD_HASH: "4a54000000000000000000000000000000000000000000000000000000000000",
  SES_ACCESS_KEY_ID: "AKIALEAKCANARY000001",
  SES_SECRET_ACCESS_KEY: "leakCanary/SecretAccessKey+0000000000000",
};
const goodEnv: any = {
  ...env, ...SECRETS, APP_ORIGIN: "https://app.example.com", SES_REGION: REGION, S3_INBOUND_BUCKET: BUCKET,
  SNS_INBOUND_TOPIC_ARN: INBOUND, SNS_ALLOWED_TOPIC_ARN: OUTBOUND,
};

const rule = ({
  enabled = "true", scan = "true", bucket = BUCKET, prefix = "", storeTopic = INBOUND as string | null, extra = "", recipients = [] as string[],
} = {}) => `<member><Name>store</Name><Enabled>${enabled}</Enabled><ScanEnabled>${scan}</ScanEnabled>` +
  `<Recipients>${recipients.map((r) => `<member>${r}</member>`).join("")}</Recipients>` +
  `<Actions>${extra}<member><S3Action><BucketName>${bucket}</BucketName>${prefix && `<ObjectKeyPrefix>${prefix}</ObjectKeyPrefix>`}` +
  `${storeTopic ? `<TopicArn>${storeTopic}</TopicArn>` : ""}</S3Action></member></Actions></member>`;
const ruleSet = (...rules: string[]) =>
  `<DescribeActiveReceiptRuleSetResponse xmlns="http://ses.amazonaws.com/doc/2010-12-01/"><DescribeActiveReceiptRuleSetResult>` +
  `<Metadata><Name>hme</Name></Metadata><Rules>${rules.join("")}</Rules></DescribeActiveReceiptRuleSetResult></DescribeActiveReceiptRuleSetResponse>`;
const sesError = (status: number, type: string, message = "") =>
  new Response(JSON.stringify({ message }), { status, headers: { "x-amzn-errortype": type } });
const s3Error = (status: number, code: string) => new Response(`<Error><Code>${code}</Code></Error>`, { status });

type Handler = () => Response | Promise<Response>;
type World = {
  account?: Handler; identity?: Record<string, Handler>; rules?: Handler; s3?: Record<string, Handler>;
  dns?: Record<string, string[] | Handler>;
};
const healthyDns = {
  "example.com MX": [`10 inbound-smtp.${REGION}.amazonaws.com.`],
  "_cuttlepost-probe.example.com MX": [`10 inbound-smtp.${REGION}.amazonaws.com.`],
  "example.com TXT": ['"v=spf1 include:amazon" "ses.com ~all"', '"google-site-verification=x"'],
  "_dmarc.example.com TXT": ['"v=DMARC1; p=quarantine"'],
};
const healthyIdentity = {
  VerifiedForSendingStatus: true, DkimAttributes: { SigningEnabled: true, Status: "SUCCESS" },
  MailFromAttributes: { MailFromDomain: "bounce.example.com", MailFromDomainStatus: "SUCCESS" },
};

/** A fake AWS + DNS. Everything is healthy unless overridden. Records requests. */
function fakeFetch(world: World = {}) {
  const requests: { method: string; url: string; body: string }[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ method: init?.method ?? "GET", url: url.href, body: String(init?.body ?? "") });
    if (url.hostname === "cloudflare-dns.com") {
      const type = url.searchParams.get("type")!;
      const answer = ({ ...healthyDns, ...world.dns } as NonNullable<World["dns"]>)[`${url.searchParams.get("name")} ${type}`];
      if (typeof answer === "function") return answer();
      return Response.json(answer
        ? { Status: 0, Answer: answer.map((data) => ({ type: type === "MX" ? 15 : 16, data })) }
        : { Status: 3 });
    }
    if (url.hostname === `email.${REGION}.amazonaws.com`) {
      if (url.pathname === "/v2/email/account") {
        return (world.account ?? (() => Response.json({ SendingEnabled: true, ProductionAccessEnabled: true, EnforcementStatus: "HEALTHY" })))();
      }
      if (url.pathname.startsWith("/v2/email/identities/")) {
        const name = decodeURIComponent(url.pathname.split("/").pop()!);
        const identities = world.identity ?? { "example.com": () => Response.json(healthyIdentity) };
        return (identities[name] ?? (() => sesError(404, "NotFoundException")))();
      }
      if (url.pathname === "/") return (world.rules ?? (() => new Response(ruleSet(rule()))))();
    }
    if (url.hostname === `${BUCKET}.s3.${REGION}.amazonaws.com`) {
      return (world.s3?.[url.pathname.slice(1)] ?? world.s3?.["*"] ?? (() => new Response("x", { status: 206 })))();
    }
    throw new Error(`unexpected request: ${url.href}`);
  }) as typeof fetch;
  return { impl, requests };
}

async function doctor(world: World = {}, overrides: Record<string, unknown> = {}, options = {}) {
  const { impl, requests } = fakeFetch(world);
  const list = await runDoctor({ ...goodEnv, ...overrides }, {
    requestUrl: "https://app.example.com/api/admin/doctor", fetchImpl: impl, ...options,
  });
  const by = Object.fromEntries(list.map((r) => [r.id, r])) as Record<string, DoctorResult>;
  return { list, by, requests };
}
const setSetting = (key: string, value: string) => db.prepare(
  "INSERT INTO settings (key,value,updated_at) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=1",
).bind(key, value).run();

beforeEach(async () => {
  await resetDb(db);
  await db.prepare("DELETE FROM destinations").run();
  await db.prepare("DELETE FROM settings WHERE key LIKE 'ses_%' OR key LIKE 'sns_%' OR key LIKE 's3_%'").run();
  await setSetting("main_global_domain", "example.com");
  await db.prepare("INSERT INTO domains (user_id,is_global,domain,active,created_at,verified_at,allow_subdomain_aliases) VALUES (1,1,'example.com',1,0,1,1)").run();
  await db.prepare("INSERT INTO mail_deliveries (external_id,semantic_id,kind,state,claim_token,lease_until,created_at,completed_at) VALUES ('ses:abc123','ses:abc123','inbound','completed','t',0,?1,?1)").bind(Date.now() - 3 * 3600_000).run();
});

test("AWS checks follow the mail provider in use", async () => {
  await useMailProvider(db, "cloudflare");
  onTestFinished(() => useMailProvider(db, "ses"));
  const cookie = "__Host-session=" + (await signSession(SECRETS.SESSION_SECRET, 1, 3600));
  const ids = async (overrides: object) => {
    const res = await createApp().request("https://app.example.com/api/admin/doctor", { headers: { cookie } },
      { ...goodEnv, ...overrides, __doctorFetch: fakeFetch().impl });
    return ((await res.json()) as { checks: DoctorResult[] }).checks.map((check) => check.id);
  };
  // Cloudflare both ways: nothing about AWS should look broken.
  const cloudflareOnly = await ids({ S3_INBOUND_BUCKET: "" });
  expect(cloudflareOnly).not.toContain("aws-credentials");
  expect(cloudflareOnly).not.toContain("dns-mx");
  expect(cloudflareOnly).toContain("encryption-key");
  // Cloudflare sends, SES still receives.
  const receivingBySes = await ids({});
  expect(receivingBySes).toContain("ses-receipt-rule");
  expect(receivingBySes).not.toContain("ses-account");
});

describe("GET /api/admin/doctor", () => {
  let admin: string; let user: string;
  beforeAll(async () => {
    admin = "__Host-session=" + (await signSession(SECRETS.SESSION_SECRET, 1, 3600));
    await db.prepare("INSERT OR IGNORE INTO users (id, passphrase_hash, created_at) VALUES (2, 'doctor-test', 0)").run();
    user = "__Host-session=" + (await signSession(SECRETS.SESSION_SECRET, 2, 3600));
  });
  const request = (cookie?: string) => createApp().request(
    "https://app.example.com/api/admin/doctor", { headers: cookie ? { cookie } : {} }, { ...goodEnv, __doctorFetch: fakeFetch().impl },
  );

  test("is admin only", async () => {
    expect((await request()).status).toBe(401);
    expect((await request(user)).status).toBe(403);
  });

  test("reports a healthy instance and is never cached", async () => {
    const res = await request(admin);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { checks } = await res.json<{ checks: DoctorResult[] }>();
    expect(checks.map((c) => c.id)).toEqual(DOCTOR_CHECKS.map((c) => c.id));
    expect(checks.filter((c) => c.status !== "ok")).toEqual([]);
  });
});

describe("safety", () => {
  test("only reads: no mail is sent and no object is written", async () => {
    const { requests } = await doctor();
    expect(requests.length).toBeGreaterThan(5);
    for (const { method, url, body } of requests) {
      expect(url).not.toContain("outbound-emails");
      if (method !== "GET") expect(body).toBe("Action=DescribeActiveReceiptRuleSet&Version=2010-12-01");
    }
  });

  test("never returns secrets, stored addresses, or AWS error text", async () => {
    const inbox = "private.person@inbox.test";
    await db.prepare("INSERT INTO destinations (user_id,email,email_hash,token,created_at) VALUES (1,?,'h','t',0)")
      .bind(await encryptDestination(inbox, env.DESTINATION_ENCRYPTION_KEY)).run();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    // AWS echoes the canonical request, the key id and the caller's ARN back.
    const chatty = `RAW-AWS arn:aws:iam::123456789012:user/hme ${SECRETS.SES_ACCESS_KEY_ID} ${SECRETS.SES_SECRET_ACCESS_KEY}`;
    const outputs: string[] = [];
    for (const [status, code] of [
      [403, "AccessDeniedException"], [403, "InvalidSignatureException"], [403, "UnrecognizedClientException"], [500, "InternalFailure"], [400, "Mystery"],
    ] as const) {
      const fail = () => sesError(status, code, chatty);
      const xml = () => new Response(`<Error><Code>${code}</Code><Message>${chatty}</Message></Error>`, { status });
      outputs.push(JSON.stringify((await doctor({ account: fail, identity: { "example.com": fail }, rules: xml, s3: { "*": xml } })).list));
    }
    const explode = () => { throw new Error(chatty); };
    outputs.push(JSON.stringify((await doctor({ account: explode, identity: { "example.com": explode }, rules: explode, s3: { "*": explode } })).list));
    // Valid status, unusable body: JSON.parse errors quote the start of their input.
    outputs.push(JSON.stringify((await doctor({ account: () => new Response(chatty), identity: { "example.com": () => new Response(chatty) } })).list));
    // Malformed values must be described, not echoed.
    const malformed = Object.fromEntries(Object.entries(SECRETS).map(([k, v]) => [k, ` ${v}`]));
    outputs.push(JSON.stringify((await doctor({}, { ...malformed, DESTINATION_ENCRYPTION_KEY: ` ${env.DESTINATION_ENCRYPTION_KEY}` })).list));
    outputs.push(JSON.stringify(errors.mock.calls));
    errors.mockRestore();

    for (const output of outputs) {
      for (const secret of [...Object.values(SECRETS), env.DESTINATION_ENCRYPTION_KEY, inbox, "RAW-AWS"]) {
        expect(output).not.toContain(secret);
      }
    }
  });

  test("one check throwing or hanging leaves the rest of the report intact", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const checks: DoctorCheck[] = [
      { id: "throws", title: "", group: "core", run: () => { throw new Error("boom"); } },
      { id: "hangs", title: "", group: "core", run: () => new Promise(() => {}) },
      { id: "fine", title: "", group: "core", run: () => ({ status: "ok", detail: "" }) },
    ];
    const results = await runDoctor(goodEnv, { requestUrl: "https://app.example.com/", checkTimeoutMs: 20 }, checks);
    expect(results.map((r) => r.status)).toEqual(["skipped", "skipped", "ok"]);
  });

  test("a stalled network request is aborted", async () => {
    const stall = ((_: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
    })) as unknown as typeof fetch;
    const results = await runDoctor(goodEnv, { requestUrl: "https://app.example.com/", fetchImpl: stall, requestTimeoutMs: 20 });
    const status = Object.fromEntries(results.map((r) => [r.id, r.status]));
    expect(status).toMatchObject({ "encryption-key": "ok", "sns-inbound": "ok", "aws-credentials": "skipped", "s3-bucket": "skipped", "dns-mx": "skipped" });
  });

  test("every problem comes with something to do about it", async () => {
    const { list } = await doctor(
      { account: () => Response.json({}), identity: {}, rules: () => new Response(ruleSet()), s3: { "*": () => s3Error(404, "NoSuchBucket") }, dns: { "example.com MX": [], "example.com TXT": [], "_dmarc.example.com TXT": [] } },
      { APP_ORIGIN: "", SNS_INBOUND_TOPIC_ARN: "", SNS_ALLOWED_TOPIC_ARN: "nope", DESTINATION_ENCRYPTION_KEY: "", SESSION_SECRET: "" },
    );
    const problems = list.filter((r) => r.status === "warn" || r.status === "fail");
    expect(problems.length).toBeGreaterThan(10);
    for (const p of problems) expect(p.fix, p.id).toBeTruthy();
  });
});

test("checks can be narrowed to the mail providers in use", () => {
  const ids = (legs: Parameters<typeof selectChecks>[1]) => selectChecks(DOCTOR_CHECKS, legs).map((c) => c.id);
  expect(ids([])).toEqual(["encryption-key", "sign-in-secrets", "app-origin", "main-domain", "dns-dmarc", "last-inbound"]);
  expect(ids(["ses-outbound"])).toContain("ses-account");
  expect(ids(["ses-outbound"])).not.toContain("s3-bucket");
});

describe("core", () => {
  test("explains a hex encryption key", async () => {
    const { by } = await doctor({}, { DESTINATION_ENCRYPTION_KEY: "ab".repeat(32) });
    expect(by["encryption-key"]).toMatchObject({ status: "fail", detail: expect.stringContaining("hex") });
  });
  test("notices a replaced encryption key", async () => {
    await db.prepare("INSERT INTO destinations (user_id,email,email_hash,token,created_at) VALUES (1,?,'h','t',0)")
      .bind(await encryptDestination("a@b.test", btoa("x".repeat(32)))).run();
    const { by } = await doctor();
    expect(by["encryption-key"]).toMatchObject({ status: "fail", detail: expect.stringContaining("can't read") });
  });
  test.each([
    [{ SESSION_SECRET: undefined }, "fail"],
    [{ SESSION_SECRET: "replace-with-openssl-rand-hex-32" }, "fail"],
    [{ AUTH_PASSWORD_HASH: "nothex" }, "fail"],
    [{ SESSION_SECRET: "short" }, "warn"],
    [{ ACTION_SECRET: "" }, "warn"],
  ])("sign-in secrets %o → %s", async (overrides, status) => {
    expect((await doctor({}, overrides)).by["sign-in-secrets"]!.status).toBe(status);
  });
  test.each([
    ["", "warn"], ["http://app.example.com", "fail"], ["https://app.example.com/path", "fail"], ["https://old.example.com", "warn"],
  ])("APP_ORIGIN %j → %s", async (APP_ORIGIN, status) => {
    expect((await doctor({}, { APP_ORIGIN })).by["app-origin"]!.status).toBe(status);
  });
  test("a TLS-terminating proxy does not look like an origin mismatch", async () => {
    expect((await doctor({}, {}, { requestUrl: "http://app.example.com/api/admin/doctor" })).by["app-origin"]!.status).toBe("ok");
  });
  test("without a main domain, domain checks wait instead of failing", async () => {
    await setSetting("main_global_domain", "");
    const { by } = await doctor();
    expect(by["main-domain"]!.status).toBe("fail");
    for (const id of ["ses-identity", "ses-mail-from", "dns-mx", "dns-spf", "dns-dmarc"]) expect(by[id]!.status, id).toBe("skipped");
  });
  test("an unverified main domain fails", async () => {
    await db.prepare("UPDATE domains SET verified_at=NULL").run();
    expect((await doctor()).by["main-domain"]!.status).toBe("fail");
  });
});

describe("aws", () => {
  test("missing read permissions are skipped with the permission named, not failed", async () => {
    const denied = () => sesError(403, "AccessDeniedException");
    const { by } = await doctor({
      account: denied, identity: { "example.com": denied }, rules: () => s3Error(403, "AccessDenied"),
    });
    expect(by["aws-credentials"]!.status).toBe("ok"); // the signature was accepted
    expect(by["ses-account"]).toMatchObject({ status: "skipped", detail: expect.stringContaining("ses:GetAccount") });
    expect(by["ses-identity"]).toMatchObject({ status: "skipped", detail: expect.stringContaining("ses:GetEmailIdentity") });
    expect(by["ses-receipt-rule"]).toMatchObject({ status: "skipped", detail: expect.stringContaining("ses:DescribeActiveReceiptRuleSet") });
  });
  test.each([
    ["UnrecognizedClientException", "", "doesn't recognise"],
    ["InvalidSignatureException", "The request signature we calculated does not match", "doesn't match"],
    ["InvalidSignatureException", "Signature expired: 20260101 is now earlier than", "request time"],
  ])("credentials: %s %s", async (type, message, detail) => {
    const { by } = await doctor({ account: () => sesError(403, type, message) });
    expect(by["aws-credentials"]).toMatchObject({ status: "fail", detail: expect.stringContaining(detail) });
  });
  test("an SMTP username is called out before any request", async () => {
    expect((await doctor({}, { SES_ACCESS_KEY_ID: "smtp-user" })).by["aws-credentials"]!.status).toBe("fail");
  });
  test("a dashboard secret that no longer decrypts is explained", async () => {
    await setSetting("ses_secret_access_key", await encryptDestination("x", btoa("y".repeat(32))));
    expect((await doctor()).by["aws-credentials"]).toMatchObject({ status: "fail", detail: expect.stringContaining("decrypted") });
  });
  test.each([
    [{ SendingEnabled: true, ProductionAccessEnabled: false }, "warn"],
    [{ SendingEnabled: false, ProductionAccessEnabled: true }, "fail"],
    [{ SendingEnabled: true, ProductionAccessEnabled: true, EnforcementStatus: "PROBATION" }, "warn"],
  ])("account %o → %s", async (account, status) => {
    expect((await doctor({ account: () => Response.json(account) })).by["ses-account"]!.status).toBe(status);
  });
  test("a parent domain's identity covers a subdomain", async () => {
    await setSetting("main_global_domain", "mail.example.com");
    const { by } = await doctor();
    expect(by["ses-identity"]).toMatchObject({ status: "ok", detail: expect.stringMatching(/^example\.com/) });
    expect(by["dns-dmarc"]).toMatchObject({ status: "ok", detail: expect.stringContaining("_dmarc.example.com") });
  });
  test("missing identity, pending DKIM and missing MAIL FROM", async () => {
    expect((await doctor({ identity: {} })).by["ses-identity"]!.status).toBe("fail");
    const { by } = await doctor({ identity: { "example.com": () => Response.json({ VerifiedForSendingStatus: true, DkimAttributes: { SigningEnabled: true, Status: "PENDING" } }) } });
    expect(by["ses-identity"]!.status).toBe("warn");
    expect(by["ses-mail-from"]!.status).toBe("warn");
  });

  test.each([
    ["missing object", { "*": () => s3Error(404, "NoSuchKey") }, "ok"],
    ["no such bucket", { "*": () => s3Error(404, "NoSuchBucket") }, "fail"],
    ["other region", { "*": () => s3Error(301, "PermanentRedirect") }, "fail"],
    ["setup object gone, message readable", { AMAZON_SES_SETUP_NOTIFICATION: () => s3Error(403, "AccessDenied") }, "ok"],
    ["recent message refused", { "*": () => s3Error(403, "AccessDenied") }, "fail"],
  ])("s3: %s → %s", async (_name, s3, status) => {
    expect((await doctor({ s3 })).by["s3-bucket"]!.status).toBe(status);
  });
  test("s3: a 403 with no known message is inconclusive", async () => {
    await db.prepare("DELETE FROM mail_deliveries").run();
    expect((await doctor({ s3: { "*": () => s3Error(403, "AccessDenied") } })).by["s3-bucket"]!.status).toBe("skipped");
  });

  const snsAction = `<member><SNSAction><TopicArn>${INBOUND}</TopicArn></SNSAction></member>`;
  const DEV_TOPIC = `${INBOUND}-dev`;
  const devRule = rule({
    storeTopic: null, recipients: ["dev.example.com"], extra: snsAction.replace(INBOUND, DEV_TOPIC),
  });
  test.each([
    ["no active set", "<DescribeActiveReceiptRuleSetResponse><DescribeActiveReceiptRuleSetResult/></DescribeActiveReceiptRuleSetResponse>", "fail", "No SES receipt rule set"],
    ["another bucket", ruleSet(rule({ bucket: "other" })), "fail", "no enabled rule"],
    ["disabled", ruleSet(rule({ enabled: "false" })), "fail", "no enabled rule"],
    ["key prefix", ruleSet(rule({ prefix: "in/" })), "fail", "prefix"],
    ["no topic", ruleSet(rule({ storeTopic: null })), "fail", "notify"],
    ["separate SNS action", ruleSet(rule({ storeTopic: null, extra: snsAction })), "warn", "150 KB"],
    ["scanning off", ruleSet(rule({ scan: "false" })), "warn", "scanning"],
    ["other recipients", ruleSet(rule({ recipients: ["other.com"] })), "fail", "doesn't cover"],
    ["apex only", ruleSet(rule({ recipients: ["example.com"] })), "warn", "subdomains"],
    ["apex and subdomains", ruleSet(rule({ recipients: ["example.com", ".example.com"] })), "ok", "stores"],
    ["second rule is ours", ruleSet(rule({ bucket: "other" }), rule()), "ok", "stores"],
    ["dev rule first, same bucket", ruleSet(devRule, rule()), "ok", "stores"],
    ["dev rule first, ours has no topic", ruleSet(devRule, rule({ storeTopic: null })), "fail", "notify"],
    ["another topic's catch-all first", ruleSet(rule({ storeTopic: DEV_TOPIC }), rule()), "ok", "stores"],
  ])("receipt rule: %s → %s", async (_name, xml, status, detail) => {
    expect((await doctor({ rules: () => new Response(xml) })).by["ses-receipt-rule"]).toMatchObject({ status, detail: expect.stringContaining(detail) });
  });

  test("topics must be set, complete and in the SES region", async () => {
    const { by } = await doctor({}, { SNS_INBOUND_TOPIC_ARN: INBOUND.replace(REGION, "us-east-1"), SNS_ALLOWED_TOPIC_ARN: "" });
    expect(by["sns-inbound"]).toMatchObject({ status: "fail", detail: expect.stringContaining("us-east-1") });
    expect(by["sns-outbound"]!.status).toBe("fail");
    expect((await doctor({}, { SNS_INBOUND_TOPIC_ARN: `${INBOUND}\n` })).by["sns-inbound"]!.status).toBe("fail");
    expect((await doctor({}, { SNS_ALLOWED_TOPIC_ARN: INBOUND })).by["sns-outbound"]!.status).toBe("warn");
  });
});

describe("dns", () => {
  test.each([
    ["dns-mx", { "example.com MX": [] }, "fail"],
    ["dns-mx", { "example.com MX": ["10 mx.google.com."] }, "fail"],
    ["dns-mx", { "example.com MX": [...healthyDns["example.com MX"], "20 mx.google.com."] }, "warn"],
    ["dns-mx", { "_cuttlepost-probe.example.com MX": [] }, "warn"],
    ["dns-mx", { "example.com MX": () => new Response("", { status: 503 }) }, "skipped"],
    ["dns-spf", { "example.com TXT": [] }, "warn"],
    ["dns-spf", { "example.com TXT": ['"v=spf1 include:_spf.google.com ~all"'] }, "warn"],
    ["dns-spf", { "example.com TXT": ['"v=spf1 include:amazonses.com ~all"', '"v=spf1 -all"'] }, "warn"],
    ["dns-dmarc", { "_dmarc.example.com TXT": [] }, "warn"],
  ] as [string, World["dns"], string][])("%s %o → %s", async (id, dns, status) => {
    expect((await doctor({ dns })).by[id]!.status).toBe(status);
  });
});

test("last inbound: nothing received yet", async () => {
  await db.prepare("DELETE FROM mail_deliveries").run();
  expect((await doctor()).by["last-inbound"]!.status).toBe("warn");
});
