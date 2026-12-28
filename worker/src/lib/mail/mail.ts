import type { Env } from "../../types";
import { fromBase64, toBase64 } from "../bytes";
import { SETTING_DEFINITIONS } from "../../config";
import { MailPermanentError, MailTransientError } from "./mail-errors";
import { sendRaw } from "../aws/ses";
import { getEnvWithOverride } from "../settings";

export const MAIL_PROVIDERS = ["ses", "cloudflare", "smtp", "direct"] as const;
export type MailProvider = typeof MAIL_PROVIDERS[number];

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

// Operator mistakes are fixed without touching the message, so mail that meets
// one is kept and retried rather than bounced.
const misconfigured = (message: string) => new MailTransientError(message, true);
const base64Of = (message: OutboundMessage) => "raw" in message ? toBase64(message.raw) : message.rawBase64;

export async function getMailOutbound(env: Env): Promise<MailOutbound> {
  const provider = (await getEnvWithOverride(env.DB, env, "mail_outbound_provider") || "ses").trim().toLowerCase();
  switch (provider) {
    case "ses": return sesOutbound(env);
    case "cloudflare": return cloudflareOutbound(env);
    case "smtp": return dockerOutbound(env, provider);
    case "direct": return dockerOutbound(env, provider);
    default: return {
      provider: provider as MailProvider,
      configured: false,
      send: async () => { throw misconfigured(`Unsupported mail_outbound_provider: ${provider}`); },
    };
  }
}

async function sesOutbound(env: Env): Promise<MailOutbound> {
  const db = env.DB;
  const [accessKeyId, secretAccessKey, region] = await Promise.all([
    getEnvWithOverride(db, env, "ses_access_key_id"),
    getEnvWithOverride(db, env, "ses_secret_access_key"),
    getEnvWithOverride(db, env, "ses_region"),
  ]);
  // Test seam: suites inject __sesSend to capture outbound mail.
  const injected = (env as any).__sesSend as typeof sendRaw | undefined;
  const ses = injected ?? sendRaw;
  const configured = !!(accessKeyId && secretAccessKey && region);
  return {
    provider: "ses",
    configured,
    async send(message) {
      if (!configured && !injected) throw misconfigured("Email sending is not configured");
      return ses({ accessKeyId, secretAccessKey, region }, { from: message.from, to: message.to, rawBase64: base64Of(message) });
    },
  };
}

function cloudflareOutbound(env: Env): MailOutbound {
  const binding = env.EMAIL;
  return {
    provider: "cloudflare",
    configured: !!binding,
    async send(message) {
      if (!binding) throw misconfigured("Cloudflare Email: EMAIL binding is not configured");
      const { sendViaCloudflare } = await import("./cloudflare-mail");
      return sendViaCloudflare(binding, {
        from: message.from,
        to: message.to,
        raw: "raw" in message ? message.raw : fromBase64(message.rawBase64),
      });
    },
  };
}

/** "smtp" (a relay) and "direct" (recipient MX) both run in the Docker host, behind one private binding. */
async function dockerOutbound(env: Env, provider: "smtp" | "direct"): Promise<MailOutbound> {
  let problem = env.SMTP_TRANSPORT ? "" : `mail_outbound_provider=${provider} requires the Docker-only SMTP_TRANSPORT binding`;
  if (provider === "direct" && !problem) {
    const hostname = await getEnvWithOverride(env.DB, env, "mail_hostname");
    if (!env.MAIL_RUNTIME) problem = "Direct delivery requires the Docker-only MAIL_RUNTIME binding";
    else if (!hostname || SETTING_DEFINITIONS.mail_hostname.validate?.(hostname)) problem = "Direct delivery requires a canonical MAIL_HOSTNAME";
  }
  return {
    provider,
    configured: !problem,
    async send(message) {
      if (problem) throw misconfigured(problem);
      let response: Response;
      try {
        response = await env.SMTP_TRANSPORT!.fetch("http://smtp.internal/send", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ from: message.from, to: message.to, rawBase64: base64Of(message) }),
        });
      } catch (error) {
        throw new MailTransientError(`SMTP transport response lost: ${String(error)}`);
      }
      if (response.ok) {
        const body = await response.json<{ providerId?: string }>().catch((): { providerId?: string } => ({}));
        return body.providerId ?? "";
      }
      const detail = (await response.text()).slice(0, 500);
      const { status } = response;
      if (status === 504) throw new MailTransientError(`SMTP acceptance uncertain: ${detail}`);
      if (status === 408 || status === 421 || status === 429 || status >= 500) {
        throw new MailTransientError(`SMTP temporary failure (${status}): ${detail}`, true);
      }
      throw new MailPermanentError(`SMTP rejected message (${status}): ${detail}`);
    },
  };
}
