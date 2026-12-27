import type { Env, ParsedReverse, ReplyAuth } from "../types";
import * as q from "../db/queries";
import { extractEmailAddress } from "../lib/address";
import { streamToBytes } from "../lib/bytes";
import { getMailOutbound } from "../lib/mail";
import { MailTransientError } from "../lib/mail-errors";
import { parseMime, setHeader, removeHeaders, getHeader, serializeMime } from "../lib/mime";
import { getNumericSetting } from "../lib/settings";
import { pushReply } from "../lib/push";
import type { DeliveryContext } from "./router";

export async function handleReply(
  message: ForwardableEmailMessage, env: Env, parsed: ParsedReverse, auth?: ReplyAuth, delivery?: DeliveryContext,
): Promise<void> {
  const db = env.DB;
  const now = Date.now();
  const domainName = message.to.slice(message.to.lastIndexOf("@") + 1).toLowerCase();
  const aliasFull = `${parsed.aliasLocal}@${domainName}`.toLowerCase();

  const alias = await q.getAlias(db, aliasFull);
  if (!alias || alias.active === 0) return;

  const userRow = await db.prepare("SELECT forwarding FROM users WHERE id = ?").bind(alias.user_id).first<{ forwarding: number }>();
  if (!userRow || userRow.forwarding === 0) {
    await q.insertEvent(db, { alias_id: alias.id, type: "reject", external_sender: parsed.externalSender, detail: "user_forwarding_disabled", ts: now });
    return;
  }

  if (alias.source === "auto_over_quota") {
    await q.insertEvent(db, { alias_id: alias.id, type: "reject", external_sender: parsed.externalSender, detail: "quota_exceeded", ts: now });
    return;
  }

  // SECURITY: reverse addresses are self-describing and therefore guessable (no random
  // token). The relay gate must bind the *authenticated* principal to a verified owner
  // destination. Each verdict authenticates a different RFC5322 field:
  //   - spfVerdict PASS ⇒ envelope MAIL FROM (message.from) is authentic.
  //   - dmarcVerdict PASS ⇒ header-From (after alignment) is authentic.
  // Accepting `spf || dmarc` while only matching the envelope lets an attacker spoof
  // MAIL FROM=owner and DKIM-sign with their own header-From to slip past. Match each
  // signal against the principal it actually authenticates. Fail closed.
  const maxInboundBytes = await getNumericSetting(db, "max_inbound_bytes");
  const rawBytes = await streamToBytes(message.raw, maxInboundBytes);
  let mime = parseMime(rawBytes);
  const subject = getHeader(mime, "Subject") ?? "";
  const rawFromHeader = getHeader(mime, "From") ?? "";
  const headerFrom = extractEmailAddress(rawFromHeader).toLowerCase();
  const envelopeFrom = message.from.toLowerCase();
  const owners = await q.ownerDestinations(db, alias.user_id, env.DESTINATION_ENCRYPTION_KEY);
  const spfOwner = auth?.spf === "PASS" && owners.has(envelopeFrom);
  const dmarcOwner = auth?.dmarc === "PASS" && !!headerFrom && owners.has(headerFrom);
  if (!spfOwner && !dmarcOwner) {
    await q.insertEvent(db, {
      alias_id: alias.id, type: "reject", external_sender: parsed.externalSender,
      detail: owners.has(envelopeFrom) || (headerFrom && owners.has(headerFrom)) ? "auth" : "not_owner", ts: now,
    });
    return;
  }

  // ABUSE: reverse addresses are guessable, so the authenticated owner gate alone does
  // not stop the owner from crafting a reverse address for an arbitrary stranger and
  // using the alias as a cold-outbound spam relay. Require a prior inbound forward from
  // the same external sender — turning this into a genuine *reply*, not an *originate*.
  // Fail closed.
  if (!(await q.hasPriorInbound(db, alias.id, parsed.externalSender))) {
    await q.insertEvent(db, { alias_id: alias.id, type: "reject", external_sender: parsed.externalSender, detail: "no_prior_contact", ts: now });
    return;
  }

  // Reply rate limit. The PER-ALIAS cap counts replies only: outbound consumes
  // SES quota and sender reputation, and a busy inbound alias must not lose
  // reply capability just because it received many forwards. The GLOBAL cap,
  // however, is the same knob the inbound path uses and means the same thing on
  // both paths — total relay volume (forward + reply) per hour across all
  // aliases — so it is counted identically here. -1 disables a cap.
  const replyCap = await getNumericSetting(db, "rate_limit_reply_per_alias");
  const globalCap = await getNumericSetting(db, "rate_limit_global");
  const userCap = await q.getUserCap(db, alias.user_id, "rate_limit_per_user");

  // ABUSE: even with first-contact + per-alias rate limiting, an authenticated owner
  // can reply to MANY DISTINCT strangers (each of whom emailed them once) and use the
  // alias as a cold-outbound spam relay. Cap the number of unique recipients an alias
  // replies to per 24h. Replying to an already-contacted correspondent never increases
  // the distinct count — only NEW recipients are gated, so ongoing threads are not
  // affected. Tripping the cap mutes the alias for 24h (inbound also pauses) to force
  // owner attention. -1 disables the cap. Fail closed.
  const distinctCap = await getNumericSetting(db, "reply_distinct_recipient_cap");
  const reservationId = delivery?.id ?? crypto.randomUUID();
  const reservationToken = crypto.randomUUID();
  const reservation = await q.reserveMailQuota(db, {
    id: reservationId, token: reservationToken, kind: "reply", aliasId: alias.id, recipient: parsed.externalSender, now,
    aliasCap: replyCap, globalCap, distinctCap, userId: alias.user_id, userCap, deliveryToken: delivery?.token,
  });
  if (reservation === "cap") {
    const hourStart = now - 3600_000;
    const active = await q.countHourlyMailQuotaReservations(db, alias.id, hourStart, now);
    const aliasRateReached = replyCap >= 0 && (await q.countEventsByTypeSince(db, alias.id, hourStart, ["reply"]) + active.aliasReplies) >= replyCap;
    const globalRateReached = globalCap >= 0 && (await q.countEventsByTypeSince(db, null, hourStart, ["forward", "reply"]) + active.global) >= globalCap;
    // The distinct-recipient cap mutes the alias for a day, so every hourly cap
    // must be ruled out first.
    const detail = aliasRateReached || globalRateReached ? "rate"
      : await q.userMailCapReached(db, alias.user_id, userCap, now) ? "user_rate"
      : "distinct_recipient_cap";
    if (detail === "distinct_recipient_cap") await q.muteAlias(db, alias.id, now + 24 * 3600_000);
    await q.insertEvent(db, { alias_id: alias.id, type: "reject", external_sender: parsed.externalSender, detail, ts: now });
    return;
  }
  if (reservation === "sending") throw new Error("Mail send in flight");

  // Strip both legacy (X-Reinjected, X-Forwarded-*, X-Original-From) and the
  // current X-HideMyEmail-* forwarding metadata so an outbound reply never
  // re-exposes the sender's destination or the forwarder hop chain.
  mime = removeHeaders(mime, [
    "From", "Sender", "Reply-To", "Return-Path", "DKIM-Signature", "Message-ID", "Received",
    "X-Reinjected", "X-Forwarded-For", "X-Forwarded-To", "X-Original-From",
    "X-HideMyEmail-Forwarded-For", "X-HideMyEmail-Forwarded-To", "X-HideMyEmail-Original-From",
    "List-Unsubscribe", "List-Unsubscribe-Post",
    // Written by the receiving MTA: they spell out the owner's envelope address.
    "Authentication-Results", "Received-SPF", "ARC-Seal", "ARC-Message-Signature", "ARC-Authentication-Results",
    "Delivered-To", "X-Original-To",
  ]);
  // Mail clients add their own copies (X-Google-Original-From, X-Sender, …).
  // Anything the owner did not address or write must not name their mailbox.
  const authored = new Set(["to", "cc", "subject", "in-reply-to", "references", "comments", "keywords"]);
  mime.headers = mime.headers.filter((h) => authored.has(h.name.toLowerCase()) ||
    ![envelopeFrom, headerFrom].some((address) => address && h.value.toLowerCase().includes(address)));
  mime = setHeader(mime, "From", alias.full_address);
  mime = setHeader(mime, "To", parsed.externalSender || message.to);
  mime = setHeader(mime, "Message-ID", `<${crypto.randomUUID()}@${domainName}>`);

  const raw = serializeMime(mime);
  let sesAccepted = reservation === "accepted";
  try {
    const mail = await getMailOutbound(env);
    if (reservation !== "accepted") {
      if (delivery && !(await q.renewDelivery(db, delivery.id, delivery.token, Date.now()))) throw new Error("Delivery lease lost");
      if (!(await q.startMailSend(db, reservationId, reservationToken, Date.now()))) throw new Error("Reservation ownership lost");
      await mail.send({ from: alias.full_address, to: parsed.externalSender, raw });
      sesAccepted = true;
      if (!(await q.markMailQuotaAccepted(db, reservationId, reservationToken))) throw new Error("Reservation ownership lost");
    }
  } catch (err) {
    await q.insertEvent(db, { alias_id: alias.id, type: "error", detail: String(err), ts: now });
    if (err instanceof Error && (err.message === "Delivery lease lost" || err.message === "Reservation ownership lost")) throw err;
    if (err instanceof MailTransientError) throw err;
    if (!sesAccepted) {
      await q.releaseMailQuota(db, reservationId, reservationToken);
      if (delivery) delivery.failure = err;
    }
    return;
  }

  if (!(await q.finishMailBookkeeping(db, { id: reservationId, token: reservationToken, aliasId: alias.id, kind: "reply", sender: parsed.externalSender, subject, now, deliveryToken: delivery?.token }))) throw new Error("Reservation ownership lost");
  // Push is explicitly noncritical and internally catches provider failures.
  await pushReply(env, alias.user_id, alias.full_address, parsed.externalSender, subject);
}
