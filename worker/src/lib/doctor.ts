import { AwsClient } from "aws4fetch";
import type { Env } from "../types";
import { streamToBytes } from "./bytes";
import { decryptDestination } from "./crypto";
import { getEnvWithOverride, getMainGlobalDomain } from "./settings";
import { getRpFromOrigin } from "./webauthn";

// Setup doctor: read-only checks that tell an operator what is missing or
// misconfigured, in plain language. Rules every check must keep:
//  - never send mail or change anything;
//  - never put a secret, a stored address, or raw AWS error text in a result
//    (AWS signature errors echo the canonical request and the access key id);
//  - "not allowed to look" is `skipped`, never `fail`. A least-privilege IAM
//    user may legitimately lack the read permissions used here.

export type DoctorStatus = "ok" | "warn" | "fail" | "skipped";
export type DoctorGroup = "core" | "aws" | "dns" | "mail";
/** One direction of one mail provider. A check runs if any it lists is in use. */
export type MailLeg = "ses-inbound" | "ses-outbound";

export interface DoctorOutcome {
  status: DoctorStatus;
  detail: string;
  /** What to do about it. Set whenever status is warn or fail. */
  fix?: string;
  docs?: string;
}
export interface DoctorResult extends DoctorOutcome { id: string; title: string; group: DoctorGroup }
export interface DoctorCheck {
  id: string;
  title: string;
  group: DoctorGroup;
  /** Omit for checks that apply whatever the mail provider is. */
  legs?: MailLeg[];
  run: (ctx: DoctorContext) => Promise<DoctorOutcome> | DoctorOutcome;
}

const DOCS = "https://tilianb.github.io/hidemyemail";
const REQUEST_TIMEOUT_MS = 5_000;
const CHECK_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 256 * 1024;

// ─── AWS probe ──────────────────────────────────────────────────────────────

type AwsFailure =
  | "no-credentials" | "bad-config" | "denied" | "bad-key" | "bad-secret" | "clock"
  | "not-found" | "no-bucket" | "wrong-region" | "unreachable" | "error";
type AwsResult = { ok: true; body: string } | { ok: false; why: AwsFailure };

const AWS_ERROR_CODES: Record<string, AwsFailure> = {
  AccessDenied: "denied",
  AccessDeniedException: "denied",
  InvalidAccessKeyId: "bad-key",
  InvalidClientTokenId: "bad-key",
  UnrecognizedClientException: "bad-key",
  SignatureDoesNotMatch: "bad-secret",
  InvalidSignatureException: "bad-secret",
  RequestTimeTooSkewed: "clock",
  RequestExpired: "clock",
  NoSuchKey: "not-found",
  NotFoundException: "not-found",
  NoSuchBucket: "no-bucket",
  PermanentRedirect: "wrong-region",
  AuthorizationHeaderMalformed: "wrong-region",
};

/** Reduce an AWS error to a category. The text itself never leaves here. */
function classifyAwsError(res: Response, body: string): AwsFailure {
  const code = res.headers.get("x-amzn-errortype")?.split(":")[0]
    ?? /<Code>(\w+)<\/Code>/.exec(body)?.[1]
    ?? /"(?:__type|code)"\s*:\s*"(?:[^"#]*#)?(\w+)"/i.exec(body)?.[1]
    ?? "";
  const known = AWS_ERROR_CODES[code];
  if (known === "bad-secret" && /expired|not yet current/i.test(body)) return "clock";
  if (known) return known;
  if (res.status === 301) return "wrong-region";
  if (res.status === 404) return "not-found";
  if (res.status === 403) {
    if (/security token/i.test(body)) return "bad-key";
    if (/signature/i.test(body)) return "bad-secret";
    if (/not authorized/i.test(body)) return "denied";
  }
  return "error";
}

/** Outcome for the failures that mean the same thing in every AWS check. */
function awsProblem(why: AwsFailure, permission: string): DoctorOutcome {
  switch (why) {
    case "denied":
      return {
        status: "skipped",
        detail: `Couldn't check: the AWS user isn't allowed to look. It needs the permission ${permission}.`,
        docs: `${DOCS}/aws-ses-setup/`,
      };
    case "no-credentials":
    case "bad-key":
    case "bad-secret":
    case "clock":
    case "bad-config":
      return { status: "skipped", detail: "Couldn't check until the AWS credentials and region above are working." };
    default:
      return { status: "skipped", detail: "Couldn't check: AWS didn't give a usable answer. Try again in a minute." };
  }
}

// ─── Context ────────────────────────────────────────────────────────────────

export interface DoctorOptions {
  /** URL the admin is using right now, compared with APP_ORIGIN. */
  requestUrl: string;
  fetchImpl?: typeof fetch;
  now?: number;
  requestTimeoutMs?: number;
  checkTimeoutMs?: number;
}

function lazy<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined;
  return () => (value ??= load());
}

type AwsConfig = { region: string; accessKeyId: string; secretAccessKey: string; secretUnreadable: boolean };
type MainDomain = { domain: string; registered: boolean; ready: boolean; subdomains: boolean };
type SesIdentity = {
  VerifiedForSendingStatus?: boolean;
  DkimAttributes?: { SigningEnabled?: boolean; Status?: string };
  MailFromAttributes?: { MailFromDomain?: string; MailFromDomainStatus?: string };
};

const AWS_REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;

/**
 * Shared, memoised lookups. Each is lazy so one that throws only breaks the
 * checks that ask for it, and checks sharing an answer cost one request.
 */
export function createDoctorContext(env: Env, options: DoctorOptions) {
  const db = env.DB;
  const doFetch = options.fetchImpl ?? fetch;
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  // Not trimmed: the mail pipeline uses values verbatim, so stray whitespace
  // has to fail validation here too.
  const setting = (key: string) => getEnvWithOverride(db, env, key);

  const aws = lazy<AwsConfig>(async () => {
    const [region, accessKeyId] = await Promise.all([setting("ses_region"), setting("ses_access_key_id")]);
    try {
      return { region, accessKeyId, secretAccessKey: await setting("ses_secret_access_key"), secretUnreadable: false };
    } catch {
      // A dashboard override is stored encrypted; a wrong key makes it unreadable.
      return { region, accessKeyId, secretAccessKey: "", secretUnreadable: true };
    }
  });

  async function awsRequest(
    service: "ses" | "s3", url: (region: string) => string, init: RequestInit & { method: string },
  ): Promise<AwsResult> {
    const config = await aws();
    if (!config.accessKeyId || !config.secretAccessKey) return { ok: false, why: "no-credentials" };
    if (!AWS_REGION.test(config.region)) return { ok: false, why: "bad-config" };
    const client = new AwsClient({ ...config, service });
    try {
      const signed = await client.sign(url(config.region), init);
      const res = await doFetch(signed.url, {
        method: init.method, headers: signed.headers, body: init.body, redirect: "manual",
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      const body = res.body ? new TextDecoder().decode(await streamToBytes(res.body, MAX_RESPONSE_BYTES)) : "";
      return res.ok ? { ok: true, body } : { ok: false, why: classifyAwsError(res, body) };
    } catch {
      return { ok: false, why: "unreachable" };
    }
  }

  const sesV2 = (path: string) =>
    awsRequest("ses", (region) => `https://email.${region}.amazonaws.com/v2/email/${path}`, { method: "GET" });

  const mainDomain = lazy<MainDomain | null>(async () => {
    const domain = await getMainGlobalDomain(db, env);
    if (!domain) return null;
    const row = await db.prepare(
      "SELECT active, verified_at, allow_subdomain_aliases FROM domains WHERE domain = ? AND is_global = 1",
    ).bind(domain).first<{ active: number; verified_at: number | null; allow_subdomain_aliases: number | null }>();
    return {
      domain, registered: !!row, ready: row?.active === 1 && row.verified_at !== null,
      subdomains: row?.allow_subdomain_aliases === 1,
    };
  });

  return {
    env, db, setting, aws, mainDomain,
    requestUrl: options.requestUrl,
    now: options.now ?? Date.now(),

    sesAccount: lazy(() => sesV2("account")),

    /** The SES identity covering the main domain: its own, or a parent's. */
    sesIdentity: lazy(async (): Promise<{ name: string; result: AwsResult } | null> => {
      const main = await mainDomain();
      if (!main) return null;
      let last: { name: string; result: AwsResult } | null = null;
      for (const name of withParents(main.domain)) {
        last = { name, result: await sesV2(`identities/${encodeURIComponent(name)}`) };
        if (last.result.ok || last.result.why !== "not-found") return last;
      }
      return last;
    }),

    activeReceiptRules: () => awsRequest("ses", (region) => `https://email.${region}.amazonaws.com/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "Action=DescribeActiveReceiptRuleSet&Version=2010-12-01",
    }),

    /** First byte of an object; enough to prove s3:GetObject works. */
    s3Probe: (bucket: string, key: string) => awsRequest(
      "s3", (region) => `https://${bucket}.s3.${region}.amazonaws.com/${encodeURIComponent(key)}`,
      { method: "GET", headers: { Range: "bytes=0-0" } },
    ),

    /** Record data for one DNS type, [] when there is none, null when the lookup failed. */
    async dns(name: string, type: "MX" | "TXT"): Promise<string[] | null> {
      try {
        const res = await doFetch(
          `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
          { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(requestTimeoutMs) },
        );
        if (!res.ok) return null;
        const json = await res.json<{ Status?: number; Answer?: { type?: number; data?: unknown }[] }>();
        if (json.Status !== 0 && json.Status !== 3) return null; // 3 = NXDOMAIN, a real "nothing there"
        const wanted = type === "MX" ? 15 : 16;
        return (json.Answer ?? []).filter((a) => a.type === wanted).map((a) => {
          const data = String(a.data ?? "");
          // Long TXT records arrive as several quoted chunks that must be joined.
          return type === "TXT" ? data.replace(/"\s+"/g, "").replace(/"/g, "") : data;
        });
      } catch {
        return null;
      }
    },
  };
}
export type DoctorContext = ReturnType<typeof createDoctorContext>;

/** a.b.example.com → itself, b.example.com, example.com (at most three names). */
function withParents(domain: string): string[] {
  const labels = domain.split(".");
  const names: string[] = [];
  for (let i = 0; i <= labels.length - 2 && names.length < 3; i++) names.push(labels.slice(i).join("."));
  return names;
}

// ─── Core configuration ─────────────────────────────────────────────────────

const PLACEHOLDER = /^(replace-with|paste-your|your-|changeme|\.\.\.$)/i;
const SECRETS_DOCS = `${DOCS}/configuration/#worker-secrets`;
const SETUP_HINT = "On a brand-new instance, run `npm run setup`. Don't run it once people have data here: it creates a new encryption key.";
const NO_DOMAIN: DoctorOutcome = { status: "skipped", detail: "Couldn't check until a main domain is set." };

async function checkEncryptionKey({ env, db }: DoctorContext): Promise<DoctorOutcome> {
  const docs = `${DOCS}/troubleshooting/#destination-decrypt-errors`;
  const key = env.DESTINATION_ENCRYPTION_KEY;
  if (!key) {
    return {
      status: "fail", docs, detail: "DESTINATION_ENCRYPTION_KEY is not set, so inbox addresses can't be stored.",
      fix: `Set it to the output of \`openssl rand -base64 32\`. ${SETUP_HINT}`,
    };
  }
  let valid = /^[A-Za-z0-9+/]{43}=$/.test(key);
  if (valid) valid = btoa(atob(key)) === key;
  if (!valid) {
    const looksHex = /^[0-9a-f]{64}$/i.test(key.trim());
    return {
      status: "fail", docs,
      detail: looksHex
        ? "DESTINATION_ENCRYPTION_KEY is a hex string. It has to be base64."
        : key !== key.trim()
          ? "DESTINATION_ENCRYPTION_KEY has spaces or a line break around it."
          : "DESTINATION_ENCRYPTION_KEY isn't base64 for exactly 32 bytes.",
      fix: "Use `openssl rand -base64 32` (not -hex). If this instance ever worked, restore the original key instead: a new one can't read stored addresses.",
    };
  }
  const stored = await db.prepare("SELECT email FROM destinations ORDER BY id DESC LIMIT 1").first<{ email: string }>();
  if (stored?.email) {
    try {
      await decryptDestination(stored.email, key);
    } catch {
      return {
        status: "fail", docs,
        detail: "The encryption key is well-formed but can't read the addresses already stored here. It was probably replaced.",
        fix: "Restore the original DESTINATION_ENCRYPTION_KEY. Mail can't be forwarded without it.",
      };
    }
  }
  return { status: "ok", detail: stored ? "Set correctly, and it can read stored addresses." : "Set correctly." };
}

function checkSignInSecrets({ env }: DoctorContext): DoctorOutcome {
  const missing = (["SESSION_SECRET", "AUTH_PASSWORD_SALT", "AUTH_PASSWORD_HASH"] as const)
    .filter((name) => !env[name] || PLACEHOLDER.test(env[name]));
  if (missing.length) {
    return {
      status: "fail", docs: SECRETS_DOCS, detail: `Not set, or still a placeholder: ${missing.join(", ")}.`, fix: SETUP_HINT,
    };
  }
  if (!/^([0-9a-f]{2}){8,}$/i.test(env.AUTH_PASSWORD_SALT) || !/^[0-9a-f]{64}$/.test(env.AUTH_PASSWORD_HASH)) {
    return {
      status: "fail", docs: `${DOCS}/troubleshooting/#login-always-fails`,
      detail: "AUTH_PASSWORD_SALT or AUTH_PASSWORD_HASH isn't in the expected format, so the admin passphrase can't match.",
      fix: "Before anyone else has an account, run `node worker/scripts/hash-password.mjs '<passphrase>'` and copy both lines exactly.",
    };
  }
  if (env.SESSION_SECRET.length < 32) {
    return {
      status: "warn", docs: SECRETS_DOCS, detail: "SESSION_SECRET is short, which makes sign-in cookies easier to forge.",
      fix: "Replace it with the output of `openssl rand -hex 32`. Everyone will have to sign in again.",
    };
  }
  if (!env.ACTION_SECRET || PLACEHOLDER.test(env.ACTION_SECRET)) {
    return {
      status: "warn", docs: SECRETS_DOCS,
      detail: "ACTION_SECRET isn't set, so unsubscribe links are signed with SESSION_SECRET and break whenever that changes.",
      fix: "Set ACTION_SECRET to the output of `openssl rand -hex 32`. Unsubscribe links already sent will stop working.",
    };
  }
  return { status: "ok", detail: "Session, sign-in and unsubscribe secrets are set." };
}

function checkAppOrigin({ env, requestUrl }: DoctorContext): DoctorOutcome {
  const docs = `${DOCS}/configuration/#plain-environment-variables`;
  const here = new URL(requestUrl);
  if (!env.APP_ORIGIN) {
    return {
      status: "warn", docs, detail: "APP_ORIGIN isn't set, so passkeys, mobile sign-in and recovery emails are off.",
      fix: `Set APP_ORIGIN to the address people use, for example https://${here.host}.`,
    };
  }
  let origin: string;
  try {
    origin = getRpFromOrigin(env.APP_ORIGIN).expectedOrigin;
  } catch {
    return {
      status: "fail", docs, detail: "APP_ORIGIN isn't a plain HTTPS address.",
      fix: `Use only the scheme and host, with no path: https://${here.host}.`,
    };
  }
  const configured = new URL(origin);
  // Compare hosts only: behind a TLS-terminating proxy the Worker sees http.
  if (configured.host !== here.host) {
    return {
      status: "warn", docs, detail: `APP_ORIGIN is ${origin}, but you opened the dashboard at ${here.host}. Passkeys only work at APP_ORIGIN.`,
      fix: `Open ${origin} instead, or change APP_ORIGIN if that address is out of date.`,
    };
  }
  return { status: "ok", detail: `People sign in at ${origin}.` };
}

async function checkMainDomain({ mainDomain }: DoctorContext): Promise<DoctorOutcome> {
  const docs = `${DOCS}/getting-started/`;
  const main = await mainDomain();
  if (!main) {
    return {
      status: "fail", docs, detail: "No main domain is set, so aliases have nowhere to live.",
      fix: "Under Domains below, add your domain, publish the TXT record it shows, then select Verify.",
    };
  }
  if (!main.registered) {
    return {
      status: "fail", docs, detail: `${main.domain} is the main domain but isn't in the Domains list.`,
      fix: "Add it under Domains below and verify it.",
    };
  }
  if (!main.ready) {
    return {
      status: "fail", docs, detail: `${main.domain} is not verified and active yet.`,
      fix: "Publish the TXT record shown under Domains below, then select Verify.",
    };
  }
  return { status: "ok", detail: `${main.domain} is verified.` };
}

// ─── AWS ────────────────────────────────────────────────────────────────────

const AWS_DOCS = `${DOCS}/aws-ses-setup/`;

async function checkAwsCredentials(ctx: DoctorContext): Promise<DoctorOutcome> {
  const { region, accessKeyId, secretAccessKey, secretUnreadable } = await ctx.aws();
  if (secretUnreadable) {
    return {
      status: "fail", docs: AWS_DOCS, detail: "The AWS secret saved in Settings can't be decrypted with the current encryption key.",
      fix: "Restore the original DESTINATION_ENCRYPTION_KEY, or enter the AWS secret again under Settings.",
    };
  }
  const missing = [
    !region && "SES_REGION", !accessKeyId && "SES_ACCESS_KEY_ID", !secretAccessKey && "SES_SECRET_ACCESS_KEY",
  ].filter(Boolean);
  if (missing.length) {
    return {
      status: "fail", docs: AWS_DOCS, detail: `Not set: ${missing.join(", ")}.`,
      fix: "Deploy the AWS template, then run `npm run setup` or set these by hand.",
    };
  }
  if (!AWS_REGION.test(region)) {
    return { status: "fail", docs: AWS_DOCS, detail: "SES_REGION isn't an AWS region code.", fix: "Use a code such as us-east-1 or eu-west-1." };
  }
  if (!/^AKIA[A-Z0-9]{12,}$/.test(accessKeyId)) {
    return {
      status: "fail", docs: AWS_DOCS, detail: "SES_ACCESS_KEY_ID isn't a long-term IAM access key (those start with AKIA).",
      fix: "Create a key with `aws iam create-access-key` for the user the template made.",
    };
  }
  const result = await ctx.sesAccount();
  // "denied" still proves the key: AWS checks the signature before permissions.
  if (result.ok || result.why === "denied") return { status: "ok", detail: `AWS accepts the access key in ${region}.` };
  switch (result.why) {
    case "bad-key":
      return {
        status: "fail", docs: AWS_DOCS, detail: "AWS doesn't recognise the access key ID. It may be deleted, disabled or mistyped.",
        fix: "Create a new access key and replace both SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY.",
      };
    case "bad-secret":
      return {
        status: "fail", docs: AWS_DOCS, detail: "The secret access key doesn't match the access key ID.",
        fix: "Replace SES_SECRET_ACCESS_KEY. An SES SMTP password won't work; it has to be an IAM secret access key.",
      };
    case "clock":
      return { status: "fail", docs: AWS_DOCS, detail: "AWS rejected the request time.", fix: "Correct the clock on the machine running HideMyEmail." };
    default:
      return {
        status: "skipped", docs: AWS_DOCS, detail: `Couldn't reach AWS SES in ${region}. Check that the region is right, then run the checks again.`,
      };
  }
}

async function checkSesAccount(ctx: DoctorContext): Promise<DoctorOutcome> {
  const result = await ctx.sesAccount();
  if (!result.ok) return awsProblem(result.why, "ses:GetAccount");
  const account = JSON.parse(result.body) as { SendingEnabled?: boolean; ProductionAccessEnabled?: boolean; EnforcementStatus?: string };
  const { region } = await ctx.aws();
  if (account.SendingEnabled === false || account.EnforcementStatus === "SHUTDOWN") {
    return {
      status: "fail", docs: AWS_DOCS, detail: `AWS has paused sending for this account in ${region}.`,
      fix: "Open the SES console, read the notice under Account dashboard and reply to AWS.",
    };
  }
  if (account.ProductionAccessEnabled !== true) {
    return {
      status: "warn", docs: AWS_DOCS, detail: `SES is in sandbox mode in ${region}: it only delivers to addresses you've verified with AWS.`,
      fix: "In the SES console, choose Request production access. Until it's granted, verify your own inbox in SES to test.",
    };
  }
  if (account.EnforcementStatus === "PROBATION") {
    return {
      status: "warn", docs: AWS_DOCS, detail: "AWS has put this account under review for bounces or complaints.",
      fix: "Open the SES console, read the review notice, and check Suppressions below.",
    };
  }
  return { status: "ok", detail: "Sending is on and the account is out of the sandbox." };
}

async function checkSesIdentity(ctx: DoctorContext): Promise<DoctorOutcome> {
  const main = await ctx.mainDomain();
  const identity = await ctx.sesIdentity();
  if (!main || !identity) return NO_DOMAIN;
  if (!identity.result.ok) {
    if (identity.result.why !== "not-found") return awsProblem(identity.result.why, "ses:GetEmailIdentity");
    return {
      status: "fail", docs: AWS_DOCS, detail: `SES has no identity for ${main.domain} in ${(await ctx.aws()).region}.`,
      fix: "Deploy the AWS template with this domain, or add the domain under Identities in the SES console with Easy DKIM on.",
    };
  }
  const data = JSON.parse(identity.result.body) as SesIdentity;
  if (!data.VerifiedForSendingStatus) {
    return {
      status: "fail", docs: AWS_DOCS, detail: `SES hasn't verified ${identity.name} yet.`,
      fix: "Publish the three DKIM CNAME records from SES (as DNS only, not proxied). AWS can take a while to notice them.",
    };
  }
  if (data.DkimAttributes?.Status !== "SUCCESS" || !data.DkimAttributes.SigningEnabled) {
    return {
      status: "warn", docs: AWS_DOCS, detail: `${identity.name} is verified, but DKIM signing isn't working. Forwards are likely to land in spam.`,
      fix: "Turn on Easy DKIM for the identity in SES and publish its three CNAME records.",
    };
  }
  return { status: "ok", detail: `${identity.name} is verified and signs mail with DKIM.` };
}

async function checkMailFrom(ctx: DoctorContext): Promise<DoctorOutcome> {
  const docs = `${DOCS}/aws-ses-setup/#custom-mail-from`;
  const identity = await ctx.sesIdentity();
  if (!identity) return NO_DOMAIN;
  if (!identity.result.ok) {
    return identity.result.why === "not-found"
      ? { status: "skipped", detail: "Couldn't check until the domain is set up in SES." }
      : awsProblem(identity.result.why, "ses:GetEmailIdentity");
  }
  const mailFrom = (JSON.parse(identity.result.body) as SesIdentity).MailFromAttributes;
  if (!mailFrom?.MailFromDomain) {
    return {
      status: "warn", docs, detail: "Bounces go to an amazonses.com address, so SPF doesn't line up with your domain. Some providers trust that less.",
      fix: `Set a custom MAIL FROM such as bounce.${identity.name} in SES.`,
    };
  }
  if (mailFrom.MailFromDomainStatus !== "SUCCESS") {
    return {
      status: "warn", docs, detail: `SES can't find the DNS records for ${mailFrom.MailFromDomain} yet.`,
      fix: `Add its MX record (10 feedback-smtp.${(await ctx.aws()).region}.amazonses.com) and SPF TXT record.`,
    };
  }
  return { status: "ok", detail: `Bounces return through ${mailFrom.MailFromDomain}.` };
}

async function checkS3(ctx: DoctorContext): Promise<DoctorOutcome> {
  const docs = `${DOCS}/troubleshooting/#s3-fetch-fails-with-403`;
  const bucket = await ctx.setting("s3_inbound_bucket");
  if (!bucket) {
    return { status: "fail", docs: AWS_DOCS, detail: "S3_INBOUND_BUCKET isn't set, so incoming mail can't be read.", fix: "Set it to the S3InboundBucket output of the AWS template." };
  }
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    return {
      status: "fail", docs: AWS_DOCS, detail: "S3_INBOUND_BUCKET isn't a usable bucket name. Use the name alone, not a URL or ARN, and no dots.",
      fix: "Set it to the S3InboundBucket output of the AWS template.",
    };
  }
  const { region } = await ctx.aws();
  const readable: DoctorOutcome = { status: "ok", detail: `Mail stored in ${bucket} can be read.` };
  // SES writes this object when a receipt rule is pointed at the bucket.
  // S3 answers 403 rather than 404 for a missing object unless the caller may
  // list the bucket, so a 403 is only meaningful for an object known to exist.
  const setup = await ctx.s3Probe(bucket, "AMAZON_SES_SETUP_NOTIFICATION");
  if (setup.ok || setup.why === "not-found") return readable;
  if (setup.why === "no-bucket") {
    return { status: "fail", docs, detail: `There is no bucket named ${bucket}.`, fix: "Set S3_INBOUND_BUCKET to the S3InboundBucket output of the AWS template." };
  }
  if (setup.why === "wrong-region") {
    return { status: "fail", docs, detail: `${bucket} isn't in ${region}. The bucket and SES have to share a region.`, fix: "Fix SES_REGION, or use a bucket in that region." };
  }
  if (setup.why !== "denied") return awsProblem(setup.why, "s3:GetObject");

  const latest = await ctx.db.prepare(
    "SELECT semantic_id, completed_at FROM mail_deliveries WHERE kind='inbound' AND state='completed' ORDER BY completed_at DESC LIMIT 1",
  ).first<{ semantic_id: string | null; completed_at: number }>();
  const messageId = /^ses:([A-Za-z0-9-]+)$/.exec(latest?.semantic_id ?? "")?.[1];
  if (latest && messageId) {
    const message = await ctx.s3Probe(bucket, messageId);
    if (message.ok || message.why === "not-found") return readable;
    if (message.why === "denied" && ctx.now - latest.completed_at < 12 * 3600_000) {
      return {
        status: "fail", docs, detail: `AWS refuses to read a message that recently arrived in ${bucket}.`,
        fix: `Allow s3:GetObject on arn:aws:s3:::${bucket}/* for the AWS user.`,
      };
    }
  }
  return {
    status: "skipped", docs,
    detail: "Couldn't confirm yet. S3 gives the same answer for \"no such message\" and \"not allowed\", so send a test email and run the checks again.",
  };
}

type XmlNode = { name: string; text: string; children: XmlNode[] };

/** Enough XML for AWS Query responses: elements and text, no attributes. */
function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: "", text: "", children: [] };
  const stack = [root];
  for (const token of xml.matchAll(/<(\/?)([\w:.-]+)[^>]*?(\/?)>|([^<]+)/g)) {
    const top = stack[stack.length - 1]!;
    if (token[4] !== undefined) top.text += token[4].trim();
    else if (token[1]) { if (stack.length > 1) stack.pop(); }
    else {
      const node: XmlNode = { name: token[2]!, text: "", children: [] };
      top.children.push(node);
      if (!token[3]) stack.push(node);
    }
  }
  return root;
}
function find(node: XmlNode | undefined, ...path: string[]): XmlNode | undefined {
  for (const name of path) node = node?.children.find((child) => child.name === name);
  return node;
}

async function checkReceiptRule(ctx: DoctorContext): Promise<DoctorOutcome> {
  const docs = `${DOCS}/troubleshooting/#mail-never-arrives`;
  const [bucket, topic, main, response] = await Promise.all([
    ctx.setting("s3_inbound_bucket"), ctx.setting("sns_inbound_topic_arn"), ctx.mainDomain(), ctx.activeReceiptRules(),
  ]);
  if (!response.ok) return awsProblem(response.why, "ses:DescribeActiveReceiptRuleSet");
  const result = find(parseXml(response.body), "DescribeActiveReceiptRuleSetResponse", "DescribeActiveReceiptRuleSetResult");
  if (!find(result, "Metadata", "Name")) {
    return {
      status: "fail", docs, detail: "No SES receipt rule set is active, so SES turns incoming mail away.",
      fix: "Run the ActivateRuleSetCommand from the AWS template's outputs. CloudFormation can't do this step for you.",
    };
  }
  if (!bucket || !topic) return { status: "skipped", detail: "Couldn't check until the S3 bucket and inbound SNS topic are set." };

  for (const rule of find(result, "Rules")?.children ?? []) {
    if (find(rule, "Enabled")?.text !== "true") continue;
    const actions = find(rule, "Actions")?.children ?? [];
    const store = actions.map((a) => find(a, "S3Action")).find((a) => find(a, "BucketName")?.text === bucket);
    if (!store) continue;
    if (find(store, "ObjectKeyPrefix")?.text) {
      return {
        status: "fail", docs, detail: "The receipt rule stores mail under a key prefix, where HideMyEmail doesn't look.",
        fix: "Remove the object key prefix from the rule's S3 action.",
      };
    }
    const viaStore = find(store, "TopicArn")?.text === topic;
    const viaSns = actions.some((a) => find(a, "SNSAction", "TopicArn")?.text === topic);
    if (!viaStore && !viaSns) {
      return {
        status: "fail", docs, detail: "The receipt rule stores mail but doesn't notify the inbound SNS topic.",
        fix: "Set the rule's S3 action to publish to SNS_INBOUND_TOPIC_ARN.",
      };
    }
    const recipients = (find(rule, "Recipients")?.children ?? []).map((r) => r.text.toLowerCase());
    if (main && recipients.length) {
      if (!recipients.includes(main.domain) && !recipients.some((r) => r.startsWith(".") && main.domain.endsWith(r))) {
        return {
          status: "fail", docs, detail: `The receipt rule doesn't cover ${main.domain}.`,
          fix: "Clear the rule's recipient conditions so it covers every verified domain.",
        };
      }
      if (main.subdomains && !recipients.some((r) => r.startsWith(".") && `.${main.domain}`.endsWith(r))) {
        return {
          status: "warn", docs, detail: `The receipt rule covers ${main.domain} but not its subdomains, so mail to subdomain aliases bounces.`,
          fix: `Clear the rule's recipient conditions, or add .${main.domain} (with the leading dot).`,
        };
      }
    }
    if (!viaStore) {
      return {
        status: "warn", docs, detail: "The receipt rule uses a separate SNS action, which bounces any email over 150 KB.",
        fix: "Delete the SNS action and set the topic on the S3 action instead.",
      };
    }
    if (find(rule, "ScanEnabled")?.text !== "true") {
      return {
        status: "warn", docs, detail: "Spam and virus scanning is off, so junk is forwarded and counts against your domain.",
        fix: "Turn on spam and virus scanning for the receipt rule.",
      };
    }
    return { status: "ok", detail: "SES stores incoming mail and notifies HideMyEmail." };
  }
  return {
    status: "fail", docs, detail: `The active receipt rule set has no enabled rule that stores mail in ${bucket}.`,
    fix: "Activate the rule set from the AWS template, or add its rule to the active one.",
  };
}

function checkTopic(name: "SNS_INBOUND_TOPIC_ARN" | "SNS_ALLOWED_TOPIC_ARN", output: string, consequence: string) {
  return async (ctx: DoctorContext): Promise<DoctorOutcome> => {
    const docs = `${DOCS}/troubleshooting/#sns-subscription-remains-pending`;
    const other = name === "SNS_INBOUND_TOPIC_ARN" ? "SNS_ALLOWED_TOPIC_ARN" : "SNS_INBOUND_TOPIC_ARN";
    const [arn, otherArn, { region }] = await Promise.all([ctx.setting(name), ctx.setting(other), ctx.aws()]);
    const fix = `Set ${name} to the ${output} output of the AWS template.`;
    if (!arn) return { status: "fail", docs: AWS_DOCS, detail: `${name} isn't set. ${consequence}`, fix };
    const topicRegion = /^arn:aws[a-z-]*:sns:([a-z0-9-]+):\d{12}:[A-Za-z0-9_-]+$/.exec(arn)?.[1];
    if (!topicRegion) return { status: "fail", docs, detail: `${name} isn't a complete topic ARN. ${consequence}`, fix };
    if (topicRegion !== region) {
      return {
        status: "fail", docs, detail: `The topic is in ${topicRegion} but SES_REGION is ${region || "not set"}. ${consequence}`,
        fix: "Create the topics in the same region as SES, or correct SES_REGION.",
      };
    }
    if (arn === otherArn) {
      return { status: "warn", docs, detail: "The inbound and outbound topics are the same.", fix: "Use two topics, one for each direction." };
    }
    return { status: "ok", detail: `Set, and in ${region}.` };
  };
}

// ─── DNS ────────────────────────────────────────────────────────────────────

const DNS_DOCS = `${DOCS}/aws-ses-setup/#dns-records`;
const DNS_FAILED: DoctorOutcome = { status: "skipped", detail: "Couldn't check: the DNS lookup failed. Try again in a minute." };

async function checkMx(ctx: DoctorContext): Promise<DoctorOutcome> {
  const main = await ctx.mainDomain();
  if (!main) return NO_DOMAIN;
  const { region } = await ctx.aws();
  if (!region) return { status: "skipped", detail: "Couldn't check until SES_REGION is set." };
  const expected = `inbound-smtp.${region}.amazonaws.com`;
  const isOurs = (record: string) => record.toLowerCase().replace(/\.$/, "").endsWith(` ${expected}`);
  const [apex, wildcard] = await Promise.all([
    ctx.dns(main.domain, "MX"),
    main.subdomains ? ctx.dns(`_hidemyemail-probe.${main.domain}`, "MX") : Promise.resolve(null),
  ]);
  if (!apex) return DNS_FAILED;
  const fix = `Add an MX record on ${main.domain}: 10 ${expected}.`;
  if (!apex.some(isOurs)) {
    return {
      status: "fail", docs: DNS_DOCS, fix,
      detail: apex.length ? `Mail for ${main.domain} is delivered somewhere else.` : `${main.domain} has no MX record, so it can't receive mail.`,
    };
  }
  if (!apex.every(isOurs)) {
    return {
      status: "warn", docs: DNS_DOCS, detail: `${main.domain} also has MX records for another mail service, so some mail may go there.`,
      fix: `Remove the other MX records if ${main.domain} is only for aliases.`,
    };
  }
  if (main.subdomains && wildcard && !wildcard.some(isOurs)) {
    return {
      status: "warn", docs: DNS_DOCS, detail: "Subdomain aliases are on, but there is no wildcard MX record for them.",
      fix: `Add an MX record on *.${main.domain}: 10 ${expected}.`,
    };
  }
  return { status: "ok", detail: `Mail for ${main.domain} is delivered to SES.` };
}

async function checkSpf(ctx: DoctorContext): Promise<DoctorOutcome> {
  const main = await ctx.mainDomain();
  if (!main) return NO_DOMAIN;
  const records = await ctx.dns(main.domain, "TXT");
  if (!records) return DNS_FAILED;
  const spf = records.filter((r) => /^v=spf1(\s|$)/i.test(r));
  if (spf.length > 1) {
    return {
      status: "warn", docs: DNS_DOCS, detail: `${main.domain} has ${spf.length} SPF records. Receivers treat that as an error.`,
      fix: "Merge them into one TXT record that includes amazonses.com.",
    };
  }
  if (!spf[0] || !/\binclude:amazonses\.com\b/i.test(spf[0])) {
    return {
      status: "warn", docs: DNS_DOCS,
      detail: spf[0] ? "The SPF record doesn't mention Amazon SES." : `${main.domain} has no SPF record.`,
      fix: spf[0] ? "Add include:amazonses.com to the existing record." : `Add a TXT record on ${main.domain}: v=spf1 include:amazonses.com ~all`,
    };
  }
  return { status: "ok", detail: "SPF allows Amazon SES to send for this domain." };
}

async function checkDmarc(ctx: DoctorContext): Promise<DoctorOutcome> {
  const main = await ctx.mainDomain();
  if (!main) return NO_DOMAIN;
  for (const name of withParents(main.domain)) {
    const records = await ctx.dns(`_dmarc.${name}`, "TXT");
    if (!records) return DNS_FAILED;
    const dmarc = records.filter((r) => /^v=DMARC1\s*(;|$)/i.test(r));
    if (dmarc.length > 1) {
      return { status: "warn", docs: DNS_DOCS, detail: `_dmarc.${name} has more than one DMARC record, so receivers ignore them all.`, fix: "Keep one." };
    }
    if (dmarc[0]) return { status: "ok", detail: `Found at _dmarc.${name}.` };
  }
  return {
    status: "warn", docs: DNS_DOCS, detail: `${main.domain} has no DMARC record. Gmail, Yahoo and Outlook expect one.`,
    fix: `Add a TXT record on _dmarc.${main.domain}: v=DMARC1; p=quarantine`,
  };
}

// ─── Mail flow ──────────────────────────────────────────────────────────────

async function checkLastInbound({ db, now }: DoctorContext): Promise<DoctorOutcome> {
  const row = await db.prepare(
    "SELECT MAX(at) AS at FROM (" +
    "SELECT MAX(completed_at) AS at FROM mail_deliveries WHERE kind='inbound' AND state='completed' " +
    "UNION ALL SELECT MAX(ts) FROM events WHERE type IN ('forward','block'))",
  ).first<{ at: number | null }>();
  if (!row?.at) {
    return {
      status: "warn", docs: `${DOCS}/troubleshooting/#mail-never-arrives`, detail: "No email has arrived yet.",
      fix: "Send a message to an alias from another account. If it doesn't show up, work through anything flagged above.",
    };
  }
  const hours = Math.max(0, Math.floor((now - row.at) / 3600_000));
  const ago = hours < 1 ? "less than an hour ago" : hours < 48 ? `${hours} hour${hours === 1 ? "" : "s"} ago` : `${Math.floor(hours / 24)} days ago`;
  return { status: "ok", detail: `The last email arrived ${ago}.` };
}

// ─── Registry and runner ────────────────────────────────────────────────────

export const DOCTOR_CHECKS: DoctorCheck[] = [
  { id: "encryption-key", title: "Encryption key", group: "core", run: checkEncryptionKey },
  { id: "sign-in-secrets", title: "Sign-in secrets", group: "core", run: checkSignInSecrets },
  { id: "app-origin", title: "Dashboard address", group: "core", run: checkAppOrigin },
  { id: "main-domain", title: "Main domain", group: "core", run: checkMainDomain },
  { id: "aws-credentials", title: "AWS credentials", group: "aws", legs: ["ses-inbound", "ses-outbound"], run: checkAwsCredentials },
  { id: "ses-account", title: "SES sending", group: "aws", legs: ["ses-outbound"], run: checkSesAccount },
  { id: "ses-identity", title: "Domain verified in SES", group: "aws", legs: ["ses-inbound", "ses-outbound"], run: checkSesIdentity },
  { id: "ses-mail-from", title: "Bounce address (MAIL FROM)", group: "aws", legs: ["ses-outbound"], run: checkMailFrom },
  { id: "ses-receipt-rule", title: "SES receipt rule", group: "aws", legs: ["ses-inbound"], run: checkReceiptRule },
  { id: "s3-bucket", title: "Mail storage (S3)", group: "aws", legs: ["ses-inbound"], run: checkS3 },
  {
    id: "sns-inbound", title: "Incoming mail topic (SNS)", group: "aws", legs: ["ses-inbound"],
    run: checkTopic("SNS_INBOUND_TOPIC_ARN", "SnsInboundTopicArn", "Incoming mail can't be processed."),
  },
  {
    id: "sns-outbound", title: "Bounce and complaint topic (SNS)", group: "aws", legs: ["ses-outbound"],
    run: checkTopic("SNS_ALLOWED_TOPIC_ARN", "SnsAllowedTopicArn", "Bounces and complaints go unnoticed."),
  },
  { id: "dns-mx", title: "MX record", group: "dns", legs: ["ses-inbound"], run: checkMx },
  { id: "dns-spf", title: "SPF record", group: "dns", legs: ["ses-outbound"], run: checkSpf },
  { id: "dns-dmarc", title: "DMARC record", group: "dns", run: checkDmarc },
  { id: "last-inbound", title: "Last email received", group: "mail", run: checkLastInbound },
];

/** Checks relevant to the mail providers in use. */
export function selectChecks(checks: DoctorCheck[], activeLegs: MailLeg[]): DoctorCheck[] {
  return checks.filter((check) => !check.legs || check.legs.some((leg) => activeLegs.includes(leg)));
}

export async function runDoctor(
  env: Env, options: DoctorOptions, checks: DoctorCheck[] = selectChecks(DOCTOR_CHECKS, ["ses-inbound", "ses-outbound"]),
): Promise<DoctorResult[]> {
  const ctx = createDoctorContext(env, options);
  return Promise.all(checks.map(async ({ id, title, group, run }) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let outcome: DoctorOutcome;
    try {
      outcome = await Promise.race([
        (async () => run(ctx))(),
        new Promise<DoctorOutcome>((resolve) => {
          timer = setTimeout(
            () => resolve({ status: "skipped", detail: "Couldn't check: it took too long. Try again in a minute." }),
            options.checkTimeoutMs ?? CHECK_TIMEOUT_MS,
          );
        }),
      ]);
    } catch {
      // The error may quote configuration, so neither return nor log it.
      console.error(`Setup doctor check failed: ${id}`);
      outcome = { status: "skipped", detail: "Couldn't check: something went wrong while running this check." };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    return { id, title, group, ...outcome };
  }));
}
