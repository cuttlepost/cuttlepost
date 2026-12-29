import type { Env } from "./types";
import { createApp } from "./api/app";
import type { CloudflareEmailEvent } from "./email/cloudflare-events";

const app = createApp();

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // Every branch preview has its own address, and a passkey only works at the address it was made
    // for. Everywhere else APP_ORIGIN decides, never the request.
    const requestEnv = env.ENVIRONMENT === "preview" ? { ...env, APP_ORIGIN: new URL(request.url).origin } : env;
    return app.fetch(request, requestEnv, ctx);
  },

  // Cloudflare Email Routing. Inert until a routing rule points at this Worker.
  async email(message: ForwardableEmailMessage, env: Env, _ctx: ExecutionContext): Promise<void> {
    const { handleCloudflareEmail } = await import("./email/cloudflare");
    await handleCloudflareEmail(message, env);
  },

  // Cloudflare Email Sending bounce/complaint events. Inert without a consumer.
  async queue(batch: MessageBatch<CloudflareEmailEvent>, env: Env, _ctx: ExecutionContext): Promise<void> {
    const { handleCloudflareEmailEvents } = await import("./email/cloudflare-events");
    await handleCloudflareEmailEvents(batch, env);
  },

  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    const now = Date.now();
    const { purgeDeletedAccounts, pruneOldEvents, pruneExpiredRevokedSessions, pruneExpiredInvites, pruneExpiredRateLimits } = await import("./lib/purge");
    await purgeDeletedAccounts(env.DB, now);
    await pruneOldEvents(env.DB, now);
    await pruneExpiredRevokedSessions(env.DB, now);
    await pruneExpiredInvites(env.DB, now);
    await pruneExpiredRateLimits(env.DB, now);
    const { pruneAbuseState } = await import("./db/abuse");
    await pruneAbuseState(env.DB, now);
  },
} satisfies ExportedHandler<Env, CloudflareEmailEvent>;
