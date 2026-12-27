import type { Env } from "../types";
import { fromBase64, toBase64 } from "./bytes";
import { MailTransientError } from "./mail-errors";
import { sendRaw } from "./ses";
import { getEnvWithOverride, getSetting } from "./settings";

export type MailProvider = "ses" | "cloudflare";

/**
 * One RFC 5322 message for exactly one recipient. `raw` lets the forwarding
 * path hand over bytes so a provider that takes bytes never pays for base64.
 */
export type OutboundMessage = { from: string; to: string } & ({ raw: Uint8Array } | { rawBase64: string });

/**
 * The only way mail leaves the app. `send` resolves with the provider's message
 * id, or rejects with MailTransientError / MailPermanentError.
 */
export interface MailOutbound {
  provider: MailProvider;
  /** False when credentials or bindings for the selected provider are missing. */
  configured: boolean;
  send(message: OutboundMessage): Promise<string>;
}

export async function getMailOutbound(env: Env): Promise<MailOutbound> {
  const provider = await getSetting(env.DB, "mail_provider");
  return provider === "cloudflare" ? cloudflareOutbound(env) : sesOutbound(env);
}

async function sesOutbound(env: Env): Promise<MailOutbound> {
  const db = env.DB;
  const accessKeyId = await getEnvWithOverride(db, env, "ses_access_key_id");
  const secretAccessKey = await getEnvWithOverride(db, env, "ses_secret_access_key");
  const region = await getEnvWithOverride(db, env, "ses_region");
  // Test seam: suites inject __sesSend to capture outbound mail.
  const ses: typeof sendRaw = (env as any).__sesSend ?? sendRaw;
  return {
    provider: "ses",
    configured: !!(accessKeyId && secretAccessKey && region),
    send: (message) => ses({ accessKeyId, secretAccessKey, region }, {
      from: message.from,
      to: message.to,
      rawBase64: "raw" in message ? toBase64(message.raw) : message.rawBase64,
    }),
  };
}

function cloudflareOutbound(env: Env): MailOutbound {
  const binding = env.EMAIL;
  return {
    provider: "cloudflare",
    configured: !!binding,
    async send(message) {
      // Operator error that a redeploy fixes: keep the mail retryable.
      if (!binding) throw new MailTransientError("Cloudflare Email: EMAIL binding is not configured");
      const { sendViaCloudflare } = await import("./cloudflare-mail");
      return sendViaCloudflare(binding, {
        from: message.from,
        to: message.to,
        raw: "raw" in message ? message.raw : fromBase64(message.rawBase64),
      });
    },
  };
}
