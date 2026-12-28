import { env } from "cloudflare:test";
import { beforeEach, expect, test, vi } from "vitest";
import { handleReply } from "../src/email/reply";
import * as q from "../src/db/queries";
import { utf8 } from "../src/lib/bytes";
import { getHeader, parseMime } from "../src/lib/mail/mime";
import { resetDb } from "./helpers";

const DB = () => env.DB as D1Database;
const OWNER = "real.person@home-mail.example";
const EXTERNAL = "boss@store.com";
const TO = "shop+boss=store.com@hidemyemail.dev";

async function reply(headers: string[], body = "my reply\r\n"): Promise<string> {
  const raw = `${headers.join("\r\n")}\r\n\r\n${body}`;
  const sent: { from: string; to: string; rawBase64: string }[] = [];
  const message = { from: OWNER, to: TO, headers: new Headers(), raw: new Response(raw).body!, rawSize: utf8(raw).length,
    setReject: vi.fn(), forward: vi.fn(), reply: vi.fn() } as unknown as ForwardableEmailMessage;
  const testEnv = { ...env, SES_ACCESS_KEY_ID: "AKIA", SES_SECRET_ACCESS_KEY: "s", SES_REGION: "us-east-1",
    __sesSend: async (_c: unknown, m: any) => { sent.push(m); return "mid"; } } as any;
  await handleReply(message, testEnv, { aliasLocal: "shop", externalSender: EXTERNAL }, { spf: "PASS" });
  expect(sent).toHaveLength(1);
  expect(sent[0]!.to).toBe(EXTERNAL);
  return atob(sent[0]!.rawBase64);
}
const names = (raw: string) => parseMime(utf8(raw)).headers.map((h) => h.name.toLowerCase());
const header = (raw: string, name: string) => getHeader(parseMime(utf8(raw)), name);

const BASE = [`From: Real Person <${OWNER}>`, `To: ${TO}`, "Subject: Re: Hi", "Date: Mon, 01 Jun 2026 10:00:00 +0000",
  "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: 7bit"];

beforeEach(async () => {
  await resetDb(DB());
  await q.createDomain(DB(), "hidemyemail.dev", OWNER);
  await q.autoCreateAlias(DB(), 1, "shop", "shop@hidemyemail.dev");
  await q.recordContact(DB(), 1, EXTERNAL, Date.now());
});

test("replies carry only allowlisted headers, whatever the receiving hop and mail client added", async () => {
  const raw = await reply([
    `Return-Path: <${OWNER}>`,
    "Received: from mail.home-mail.example (mail.home-mail.example [203.0.113.7])",
    ` by inbound-smtp.us-east-1.amazonaws.com with SMTP id abc for ${TO};`,
    "\tMon, 01 Jun 2026 10:00:01 +0000 (UTC)",
    "X-SES-Spam-Verdict: PASS",
    "X-SES-Virus-Verdict: PASS",
    "Received-SPF: pass (spfCheck: domain of home-mail.example designates 203.0.113.7 as permitted sender)",
    ` client-ip=203.0.113.7; envelope-from=${OWNER};`,
    "\thelo=mail.home-mail.example;",
    "Authentication-Results: amazonses.com;",
    ` spf=pass (spfCheck: ok) client-ip=203.0.113.7; envelope-from=${OWNER};`,
    ` dkim=pass header.i=@home-mail.example;`,
    ` dmarc=pass header.from=home-mail.example;`,
    `authentication-RESULTS: second.example; smtp.mailfrom=${OWNER}`,
    `RECEIVED-spf: pass envelope-from=${OWNER}`,
    "X-SES-RECEIPT: opaque",
    "X-SES-DKIM-SIGNATURE: a=rsa-sha256; d=amazonses.com",
    `ARC-Authentication-Results: i=1; mx.example; smtp.mailfrom=${OWNER}`,
    "ARC-Seal: i=1; d=home-mail.example", "ARC-Message-Signature: i=1; d=home-mail.example",
    "DKIM-Signature: v=1; d=home-mail.example", "X-Google-DKIM-Signature: v=1; d=1e100.net",
    "X-Received: by 2002:a05:1 with SMTP id q", "X-Gm-Message-State: opaque", "X-Google-Smtp-Source: opaque",
    `X-Google-Original-From: ${OWNER}`, "X-Originating-IP: [203.0.113.7]", "User-Agent: Mozilla Thunderbird",
    "X-Mailer: Apple Mail", `Autocrypt: addr=${OWNER}; keydata=AAAA`, `X-Sender: ${OWNER}`,
    `Delivered-To: ${OWNER}`, `Disposition-Notification-To: ${OWNER}`, `Return-Receipt-To: ${OWNER}`,
    `Resent-From: ${OWNER}`, `Reply-To: ${OWNER}`, `Sender: ${OWNER}`, "Organization: Real Person Ltd",
    "Message-ID: <abc@home-mail.example>", ...BASE,
  ]);

  expect(raw.toLowerCase()).not.toContain("home-mail");
  expect(raw).not.toContain("203.0.113.7");
  expect(raw).not.toContain("Real Person");
  expect(names(raw).sort()).toEqual([
    "content-transfer-encoding", "content-type", "date", "from", "message-id", "mime-version", "subject", "to",
  ]);
  expect(header(raw, "From")).toBe("shop@hidemyemail.dev");
  expect(header(raw, "To")).toBe(EXTERNAL);
  expect(header(raw, "Message-ID")).toMatch(/^<[0-9a-f-]+@hidemyemail\.dev>$/);
  expect(header(raw, "Subject")).toBe("Re: Hi");
  expect(raw).toContain("\r\n\r\nmy reply\r\n");
});

test("Cc and Bcc never reach the external sender", async () => {
  const raw = await reply([...BASE, `Cc: Real Person <${OWNER}>, colleague@work.example`, `bcc: ${OWNER}`]);
  expect(names(raw)).not.toContain("cc");
  expect(names(raw)).not.toContain("bcc");
  expect(raw).not.toContain("colleague@work.example");
  expect(raw).not.toContain(OWNER);
});

test("threading headers survive, minus message ids minted by the owner's own mail domain", async () => {
  const raw = await reply([...BASE, "In-Reply-To: <orig-1@store.com>",
    "References: <orig-0@store.com>\r\n <mine@Home-Mail.example>\r\n\t<sent@hidemyemail.dev> <orig-1@store.com>"]);
  expect(header(raw, "In-Reply-To")).toBe("<orig-1@store.com>");
  expect(header(raw, "References")).toBe("<orig-0@store.com> <sent@hidemyemail.dev> <orig-1@store.com>");
  expect(raw.toLowerCase()).not.toContain("home-mail");
});

test("a follow-up to the owner's own message does not reveal its original message id", async () => {
  const raw = await reply([...BASE, "In-Reply-To: <mine@home-mail.example>", "References: <orig-1@store.com> <mine@home-mail.example>"]);
  expect(header(raw, "In-Reply-To")).toBeUndefined();
  expect(header(raw, "References")).toBe("<orig-1@store.com>");
});

test("message ids are kept when owner and correspondent share a mail provider", async () => {
  await DB().prepare("UPDATE domains SET default_destination=? WHERE id=1").bind("someone@store.com").run();
  await DB().prepare("INSERT INTO destinations (user_id, email, email_hash, token, verified_at, created_at) VALUES (1,?,?,?,1,1)")
    .bind(OWNER, "h-reply-privacy", "t-reply-privacy").run();
  const raw = await reply([...BASE, "In-Reply-To: <orig-1@store.com>", "References: <orig-1@store.com> <x.someone@store.com>"]);
  expect(header(raw, "In-Reply-To")).toBe("<orig-1@store.com>");
  expect(header(raw, "References")).toBe("<orig-1@store.com>");
});

test("Auto-Submitted is preserved so autoresponders do not answer each other", async () => {
  expect(header(await reply([...BASE, "auto-submitted: auto-replied"]), "Auto-Submitted")).toBe("auto-replied");
});

test("duplicate single-valued headers collapse to the first", async () => {
  const raw = await reply([...BASE, "Subject: second", "Content-Type: text/html"]);
  expect(names(raw).filter((n) => n === "subject")).toHaveLength(1);
  expect(header(raw, "Content-Type")).toBe("text/plain; charset=utf-8");
});

test("multipart replies keep their structure and body bytes untouched", async () => {
  const body = "--b1\r\nContent-Type: text/plain\r\n\r\nhi\r\n--b1\r\nContent-Type: text/html\r\n\r\n<p>hi</p>\r\n--b1--\r\n";
  const raw = await reply([...BASE.slice(0, 5), 'Content-Type: multipart/alternative;\r\n boundary="b1"'], body);
  expect(header(raw, "Content-Type")).toBe('multipart/alternative; boundary="b1"');
  expect(raw.endsWith(`\r\n\r\n${body}`)).toBe(true);
});
