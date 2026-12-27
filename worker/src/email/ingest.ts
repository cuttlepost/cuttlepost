import type { Env, ReplyAuth } from "../types";
import * as q from "../db/queries";
import { MailTransientError } from "../lib/mail-errors";
import { routeEmail, type DeliveryContext } from "./router";

/**
 * Route a message whose durable delivery claim the caller already holds, then
 * settle that claim. Shared by both ingress paths (SES/SNS and Cloudflare Email
 * Routing) so their retry behaviour cannot drift.
 *
 * Throws when the message must be retried.
 */
export async function processClaimedDelivery(
  message: ForwardableEmailMessage, env: Env, auth: ReplyAuth, delivery: DeliveryContext,
  // True when the caller answers the sending server and will report
  // delivery.failure to it: a replay must then be processed again.
  options: { reportsFailure?: boolean } = {},
): Promise<"completed" | "failed" | "lease_lost"> {
  try {
    // routeEmail dispatches reverse-alias replies → handleReply, everything else → handleInbound.
    await routeEmail(message, env, undefined, auth, delivery);
  } catch (err) {
    // A timeout/network failure may have reached the provider. Keep both the
    // delivery claim and sending fence until their deadline prevents an
    // immediate, potentially duplicate send on retry.
    if (!(err instanceof MailTransientError)) await q.releaseDelivery(env.DB, delivery.id, delivery.token);
    throw err;
  }

  if (options.reportsFailure && delivery.failure !== undefined) {
    await q.releaseDelivery(env.DB, delivery.id, delivery.token);
    return "failed";
  }

  const row = await env.DB.prepare("SELECT state FROM mail_deliveries WHERE external_id=? AND claim_token=?")
    .bind(delivery.id, delivery.token).first<{ state: string }>();
  if (row?.state !== "completed" && !(await q.completeDelivery(env.DB, delivery.id, delivery.token, Date.now()))) return "lease_lost";
  return "completed";
}
