import type { Env, ReplyAuth } from "../types";
import * as q from "../db/queries";
import { isRefusedForNow, MailTransientError } from "../lib/mail/mail-errors";
import { routeEmail, type DeliveryContext } from "./router";

/** Route a message whose delivery claim the caller holds, then settle the claim. Throws to ask for a retry. */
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
    // The provider may have accepted this one. Keep the claim and the send fence until they expire,
    // so an immediate retry cannot send it twice.
    if (!(err instanceof MailTransientError) || isRefusedForNow(err)) await q.releaseDelivery(env.DB, delivery.id, delivery.token);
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
