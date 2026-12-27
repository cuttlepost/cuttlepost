import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/api/app";
import { signFreshAuth, signSession } from "../src/lib/auth";
import { utf8 } from "../src/lib/bytes";
import { getMailOutbound } from "../src/lib/mail";
import { MailPermanentError, MailTransientError } from "../src/lib/mail-errors";
import { SesPermanentError, SesTransientError } from "../src/lib/ses";
import { resetDb } from "./helpers";

const DB = () => env.DB as D1Database;
const SES = { SES_ACCESS_KEY_ID: "AKIA", SES_SECRET_ACCESS_KEY: "s", SES_REGION: "us-east-1" };

beforeEach(async () => {
  await resetDb(DB());
  await DB().prepare("DELETE FROM settings WHERE key='mail_outbound_provider'").run();
});

describe("provider selection", () => {
  test("SES is the default", async () => {
    const sent: any[] = [];
    const mail = await getMailOutbound({ ...env, ...SES, __sesSend: async (c: any, m: any) => { sent.push([c, m]); return "ses-id"; } } as any);
    expect(mail).toMatchObject({ provider: "ses", configured: true });
    expect(await mail.send({ from: "a@alias.dev", to: "real@me.com", raw: utf8("x") })).toBe("ses-id");
    expect(sent).toEqual([[{ accessKeyId: "AKIA", secretAccessKey: "s", region: "us-east-1" }, { from: "a@alias.dev", to: "real@me.com", rawBase64: btoa("x") }]]);
  });

  test("SES without credentials is not configured", async () => {
    expect((await getMailOutbound({ ...env } as any)).configured).toBe(false);
  });

  test("SES errors are provider-neutral mail errors", () => {
    expect(new SesTransientError("x")).toBeInstanceOf(MailTransientError);
    expect(new SesPermanentError("x")).toBeInstanceOf(MailPermanentError);
  });
});

describe("mail_outbound_provider setting", () => {
  const patch = async (value: string) => {
    const cookie = `__Host-session=${await signSession("s", 1, 3600)}; __Host-fresh-auth=${await signFreshAuth("s", 1, 300)}`;
    return createApp().request("/api/admin/settings", {
      method: "PATCH", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ mail_outbound_provider: value }),
    }, { ...env, SESSION_SECRET: "s" } as any);
  };
  test("accepts ses and refuses an incomplete provider", async () => {
    expect((await patch("ses")).status).toBe(200);
    expect((await patch("smtp")).status).toBe(400);
  });
});

test("no module bypasses the outbound abstraction", async () => {
  const sources = (import.meta as any).glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const offenders = Object.entries(sources)
    .filter(([path]) => !/\/lib\/(mail|ses)\.ts$/.test(path))
    .filter(([, source]) => /\bsendRaw\b|__sesSend|\.EMAIL\.send|\bSMTP_TRANSPORT[!?]*\.fetch/.test(source))
    .map(([path]) => path);
  expect(Object.keys(sources).length).toBeGreaterThan(20);
  expect(offenders).toEqual([]);
});
