# Security rules (do not weaken)

Read the sections your change touches. The public explanation is in
[docs/SECURITY.md](../docs/SECURITY.md).

## Stored data and keys

- Destination emails are AES-encrypted at rest (`lib/crypto.ts`) and looked up by
  HMAC hash (`email_hash`). Never store or log plaintext addresses.
- API keys for the addy.io-compatible `/api/v1` surface are shown once and stored as
  SHA-256 only (`lib/auth/api-keys.ts`). Creating or revoking one is fresh-auth gated like
  passkey enrolment. `/api/v1` authenticates only by Bearer key. It must never read
  session cookies, and its CORS policy (any origin, credentials OFF) depends on that.
- A destination's PGP key (`lib/mail/pgp.ts`) contains the user's address: store it with
  `sealPgpKey`, never in plain text. Forwards to it go through `seal` in `inbound.ts`
  on BOTH paths, and mail that cannot be encrypted is never sent.
- The setup doctor never returns secrets, addresses or raw AWS error text, and reports
  missing permission as "skipped". A new AWS call needs the permission in
  `infra/aws/hidemyemail.yaml` and the docs.

## Sign-in and accounts

- Sensitive account operations (MFA changes, data export, account deletion) require
  fresh auth via `hasFreshAuth` (`worker/src/api/auth-helpers.ts`), not only a session:
  the `__Host-fresh-auth` cookie for web clients, or the `X-Fresh-Auth` header (issued
  only in token-mode login responses) for native bearer clients.
- Dashboard `X-Expected-User-ID` is an optional tab-account consistency hint, never
  authentication. Compare it with the verified session in the session guard so
  shared-cookie changes cannot retarget a stale tab's operation.
- API responses are `no-store`. Sign-out relies on that, because it no longer clears the
  browser's cache.
- WebAuthn derives its RP ID and expected origin only from canonical `APP_ORIGIN`,
  never request headers. Passkey challenges and native app-auth codes are one-time
  artifacts; preserve atomic consumption before admission.
- Account recovery rotates `auth_version` and revokes every credential class: sessions,
  fresh-auth credentials, MFA, passkeys, and API keys. Native bearer credentials are
  bound to a canonical server origin in both mobile clients.
- Create accounts only inside `withRegistrationSlot`. Invite codes are stored as
  SHA-256, spent in the same D1 batch as the user insert, and all bad codes get the
  same answer.
- A withheld verification email must look like a success to the caller, and an
  unverified destination's token is never returned or exported.
- Unauthenticated auth-adjacent endpoints (`/login`, `/register`, `/restore`, recovery)
  are IP-rate-limited via the `rate_limits` table.
- State-changing public endpoints must be POST. Unsubscribe GET only renders a confirm
  form, because mail scanners prefetch GET links.

## Receiving and replying

- Reverse-alias replies are gated by SES SPF/DMARC verdicts AND a first-contact check
  (`hasPriorInbound`), because reverse addresses are guessable. The `contacts` table is
  the source of truth for that gate; preserve contact rows independently of event
  retention.
- `POST /api/contact` mails only the operator's own verified inbox, never an address from
  the request, and must not return, log or publish that inbox.
- Only an authenticated sender becomes a contact: SPF pass, or DMARC pass with `From`
  equal to the envelope sender.
- Reply headers are an allowlist (`lib/mail/reply-headers.ts`); never go back to a denylist.
  Inbound headers that steer replies elsewhere are dropped on both forwarding paths
  (`lib/mail/forward-headers.ts`).
- Resolve a destination of "global" only through `resolveDestination` in `inbound.ts`; a
  default destination counts only when it is verified.
- Inbound forwards respect SES spam/virus verdicts (`spam_verdict_action`,
  `virus_verdict_action`). Forwarded mail is DKIM-signed by the alias domain, so
  forwarding junk burns the operator's sender reputation.
- For mail received by Cloudflare, trust only the first `Authentication-Results` header
  with id `mx.cloudflare.net`, and only DMARC. Fail closed.

## Sending and delivery

- All outbound mail goes through `lib/mail/mail.ts` (a test enforces this).
- Count per-user mail from `user_mail_activity`, never from `events`: users can delete
  rows they own.
- SNS webhooks verify signatures and TopicArn before acting.
- SNS/SES processing uses durable delivery claims and quota reservations to fence
  retries and concurrent sends; do not replace them with read-then-write checks or
  acknowledge retryable failures as completed.

## Docker mail and proxies

- Built-in Docker SMTP acknowledges DATA only after its AES-256-GCM queue file is
  fsynced and atomically renamed. Direct-to-MX delivery signs finalized MIME, rejects
  private/reserved DNS targets, and keeps temporary or uncertain sends queued; never
  expose queued MIME, envelopes, or DKIM private keys in status.
- The standalone reference gateway shares the built-in queue/scanner modules, uses a
  separate `GATEWAY_QUEUE_KEY`, strips sender control headers, and relays only completed
  spam/virus scans with a stable durable queue ID. Its app handoff requires
  authenticated, verified STARTTLS and stays unpublished.
- Docker trusts `X-HideMyEmail-Client-IP` only from an exact socket peer listed in
  `TRUSTED_PROXY_IPS`; the proxy must overwrite, never append, that header.
