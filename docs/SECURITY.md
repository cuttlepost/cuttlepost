# Security Notes

For vulnerability reporting and supported versions, see the root [Security Policy](../SECURITY.md).

## Threat model

HideMyEmail handles email relay. The main security goals are:

- Do not become an open relay.
- Do not expose real destination inbox addresses to external senders.
- Do not trust spoofable webhook input.
- Protect destination email addresses stored in D1.
- Keep admin and user operations scoped to the authenticated user.
- Keep bearer credentials bound to the server origin that issued them.
- Prevent retries and concurrent requests from repeating external side effects.

## Relay controls

Reply-from-alias is gated by multiple checks:

1. The reverse alias must decode to a known alias/external sender pair.
2. The envelope sender must match a verified destination for the alias owner.
3. The inbound provider's SPF verdict must pass for the envelope sender, or its
   DMARC verdict for the `From` owner. For mail received by Cloudflare, only the
   DMARC result in the header Cloudflare itself prepends counts. Without it the
   reply is refused. See [Cloudflare Email setup](CLOUDFLARE_EMAIL.md#how-it-behaves).
4. The correspondent must have written to the alias before, from a sending
   address that passed SPF, or DMARC when the `From` header names that same
   address. Mail that passes neither is still forwarded, but a reply to it is
   refused and logged as `no_prior_contact`.
5. Failures are rejected instead of relayed.

## What a reply hides, and what it cannot

A reply sent through a reverse address carries only the headers needed to show
and thread it: `Subject`, `Date`, `In-Reply-To`, `References`, `MIME-Version`,
`Content-*`, and `Auto-Submitted`. `From`, `To`, and `Message-ID` are set by the
Worker. Everything else your mail client or provider added is dropped.

- `Cc` and `Bcc` are dropped. A reply goes to the one correspondent behind the
  reverse address, and nobody else receives a copy from the alias.
- Message ids created under your own mail domain are removed from the threading
  headers.

The message **body is not rewritten**. The Worker cannot remove your name or
address from a signature, quoted text, an attachment or its metadata, or a
forwarded message. Check these before you reply. Two habits also bypass the
alias completely, because your mail client then sends directly from your real
mailbox: choosing Reply All when other people are on `To` or `Cc`, and accepting
a calendar invitation.

On the way in, headers that ask for read receipts or redirect replies are
removed, so a mail client does not answer them from your real address.

## PGP encryption of forwards

A user can add an OpenPGP public key to an inbox on the Destinations page. Mail
forwarded there is then sent as PGP/MIME (RFC 3156), with the text, HTML and
attachments encrypted.

What it protects: the copy your mail provider and any relay in between receive.
What it does not:

- The server handles each message in plain text before encrypting it. With SES,
  the original also stays in the S3 bucket until your lifecycle rule deletes it.
- The sender, subject, date and other headers stay readable.
- Notices from the service itself, such as quota warnings, are not encrypted.
- Replies are not encrypted, because the correspondent's key is unknown.

The Outlook and Apple Mail apps on phones cannot open these messages, so check that
your mail app supports PGP before you add a key.

Turn off signing and "attach my public key" in your mail client when you reply
from an alias. A PGP public key and signature identify your real address, and the
message body is not rewritten.

How it behaves:

- If encryption fails, the message is rejected and logged as `pgp_failed`. It is
  never sent readable instead.
- A key must be able to encrypt when it is added, so expired, revoked and weak
  keys are refused. If it expires later, mail is still encrypted with it, because
  you can still decrypt that. Replace a key that you revoke or lose.
- Mail that the sender already encrypted with PGP/MIME is passed on as it is.
- Adding, replacing or removing a key needs fresh authentication. The key contains
  your address, so it is stored encrypted like a destination.

Encryption makes a message about a third larger, which counts towards your mail
provider's size limit.

## SNS webhook validation

SNS endpoints validate AWS SNS signatures and exact topic ARNs:

- `SNS_INBOUND_TOPIC_ARN` for `/api/ses/inbound`
- `SNS_ALLOWED_TOPIC_ARN` for `/api/ses/notification`

Use separate topics for inbound receipts and outbound SES events.
Both ARNs must be configured for their endpoint to operate. The Worker verifies
the AWS signature and certificate before checking the exact `TopicArn`.
`SNS_SECRET` is obsolete; do not add a shared secret to webhook URLs.

## SMTP trust boundaries

Docker's built-in receiver treats public SMTP input as untrusted. It checks
recipients before DATA, queues accepted MIME in encrypted storage, then derives
SPF, DKIM, DMARC, spam, and virus results with the bundled scanners.

External-gateway mode accepts verdicts only through a private SMTP listener
protected by verified TLS, dedicated authentication, and an optional exact-peer
allowlist. The gateway must strip sender-supplied control headers before adding
one trusted `X-HideMyEmail-Gateway-Result`. SMTP AUTH never implies an SPF,
DMARC, spam, or virus pass. Keep the listener off the public MX interface.

The reference gateway uses a separate encrypted queue and `GATEWAY_QUEUE_KEY`,
not the app's destination key. It admits only exact configured domains, removes
forged control headers, and withholds handoff when spam or virus scans fail to
complete. Only the app mounts the private TLS key; the gateway mounts the public
trust certificate. Keep both queue volumes and their respective keys in backups.

Provider SMTP and direct delivery remain private Miniflare service bindings;
the HTTP server does not expose an arbitrary-send endpoint. Direct delivery
rejects private and reserved DNS targets before connecting.

## Authentication boundaries

- WebAuthn derives its RP ID and expected origin from canonical `APP_ORIGIN`,
  never a request header.
- Authentication rate-limit admission and MFA backup-code consumption use
  conditional D1 writes so concurrent requests cannot share the final slot or
  code.
- Password-authenticated MFA login challenges contain a random nonce and are
  claimed once in D1. TOTP, backup-code, and passkey completion share that
  parent claim, and backup-code or passkey state changes commit atomically with
  it so a replay cannot mint another session or partially advance state.
- Passkey challenges and native app-auth codes are one-time artifacts. Passkey
  assertion counters use compare-and-swap updates, so concurrent assertions
  verified against the same positive counter cannot both succeed.
- Sensitive account operations require a 10-minute fresh-auth credential in
  addition to the seven-day session. When it expires, the dashboard and native
  apps confirm the current account in place with its passphrase and enabled MFA
  or with one of that account's passkeys, then retry only the interrupted
  operation once. Web elevation replaces only the HttpOnly fresh-auth cookie;
  native elevation replaces only the memory-held fresh-auth token. Neither path
  changes the session principal or returns a bearer credential to browser code.
- Account recovery revokes sessions, fresh-auth credentials, MFA, passkeys,
  and API keys by advancing `auth_version` in the winning transaction.
- Native credentials are bound to canonical HTTPS origins. Origin changes,
  sign-out, and stale request failures cannot affect a replacement session.
- Dashboard requests carry the account ID loaded by that tab as an optional
  `X-Expected-User-ID` hint. The session guard rejects mismatches on the actual
  operation, closing the race between a profile check and shared-cookie changes
  in another tab. This is an additional consistency check, not authentication;
  a stale tab must be reloaded before acting on the newly signed-in account.

## MIME handling

The Worker performs header surgery on raw MIME bytes:

- Headers are parsed and rewritten.
- Body bytes are preserved.
- Unsafe authentication and routing headers are stripped before re-injection.
- Forwarded mail gets traceability headers.
- SNS JSON, S3 MIME, reply MIME, error bodies, and signing certificates are
  bounded before full allocation.

Do not decode an entire MIME message as text when changing this code; attachments can be binary.

SNS and SES identities are stored in durable delivery claims. Claim tokens
fence expired workers, quota is reserved before SES, and durable bookkeeping
completes in one fenced D1 batch. A process crash after SES accepts a message
but before local acceptance is recorded remains ambiguous; retries wait for the
five-minute send fence before reclaiming it.

## Secret handling

Keep these private:

- `SESSION_SECRET`
- `ACTION_SECRET`
- `DESTINATION_ENCRYPTION_KEY`
- `SES_ACCESS_KEY_ID`
- `SES_SECRET_ACCESS_KEY`
- `SMTP_OUTBOUND_PASSWORD`
- `SMTP_INBOUND_USERNAME` and `SMTP_INBOUND_PASSWORD`
- `GATEWAY_QUEUE_KEY` and handoff TLS private keys
- password hash and salt values

`SES_REGION`, `S3_INBOUND_BUCKET`, and SNS topic ARNs are not secret, but they are deployment-specific. Store them in Cloudflare environment variables. Do not hard-code public repo defaults.

## What the operator can see

Mail is not end-to-end encrypted by this service. Whoever runs a server can
technically read the mail that passes through it, and its AWS or Cloudflare
account. Encryption at rest protects destination addresses if the database alone
leaks; it does not protect them from the operator, who holds the key. Subjects
and senders of recent mail are stored in the activity log. Only use a server run
by someone you trust.

## Destination encryption

Destination emails are encrypted in D1 with `DESTINATION_ENCRYPTION_KEY`.
Use base64 encoding of exactly 32 random bytes:

```bash
openssl rand -base64 32
```

Do not rotate this key unless you plan a data migration. Existing encrypted destination rows need the same key to decrypt.

## Public registration

Registration is disabled by default. Enable it if you intentionally run a multi-user instance.

If enabled:

- Lower the default limits. See
  [limits for a public deployment](CONFIGURATION.md#limits-for-a-public-deployment).
- Set `APP_ORIGIN`, so that emailed links never depend on the request host.
- Set `terms_url`, `privacy_url`, and either `contact_url` or `support_email`.
- Keep rate limits active.
- Review CORS origins.
- Verify all user/domain scoping changes carefully.

To admit specific people instead, leave registration disabled and use
[invites](GETTING_STARTED.md#invite-people). Codes are 192-bit random values
stored only as SHA-256, expire after at most 30 days, and are spent in the same
transaction that creates the account, so one link can never create two accounts.
Creating an invite requires fresh authentication. The public check and
registration endpoints give the same answer for unknown, used, revoked and
expired codes, and count each failure against the per-IP login rate limit. The
code travels in the URL fragment, which browsers do not send to servers. Anyone
holding an unused link can redeem it, so send it privately.

### Abuse controls

Accounts are free, so every limit below assumes an attacker can hold several.

- **Registration.** Successful registrations have a daily limit per source IP
  and for the whole deployment. Counters store a keyed digest of the IP.
- **Verification email.** Anyone can type a stranger's address into the
  Destinations page. Sends are limited per user and, across all users, per
  recipient mailbox. The counter key is an HMAC of the address.
- **Suppressed recipients.** After a permanent bounce or a spam complaint, that
  address gets no more verification email, whichever account asks. Deleting the
  destination does not clear this. A complaint covers the whole mailbox,
  including plus-tagged variants. An admin clears it under Suppressions.
- **No cross-account hints.** When mail is withheld because of what other
  accounts did, the user gets the normal success response and no email. If
  someone reports a missing verification email, check Suppressions in Admin.
  A mailbox that reached its daily limit is logged without its address.
- **Forwarding loops.** A destination cannot be on an alias domain of this
  deployment, or on any subdomain of a domain that lets users claim subdomains.
- **Mail volume.** Forwards and replies have an hourly limit per user, in
  addition to the per-alias and global limits.

All of these claims are single conditional D1 writes, so concurrent requests
cannot share the last slot. User 1 is exempt from the per-user limits.

### Handling an abusive account

The Users table in Admin shows each user's forwards and replies for the last 24
hours, and bounces and complaints for the last 7 days. Feedback counts against
the owner of the alias that sent the message, including complaints from people
the user replied to. Deleting an alias or destination does not remove it.

Switch off **Login** to disable an account. That ends its sessions and API
access, and also switches off **Email**, which stops forwards and replies.
Switch **Email** back on separately if only the login should be blocked.
Accounts that were disabled before this behavior was added keep their existing
**Email** setting, so check them once after upgrading.

## Operational checklist

Before making an instance public:

- Use least-privilege AWS IAM credentials.
- Verify SPF, DKIM, and DMARC for every sending domain.
- Configure exact SNS topic ARNs.
- Configure exact `APP_ORIGIN` before enabling passkeys. A newly verified
  passkey can also confirm MFA disable and MFA backup-code regeneration without
  requiring access to the current authenticator. The Worker binds each
  passkey challenge to the current account, authentication version, and one
  selected MFA action, then consumes it once without replacing the session.
  The same account-bound passkey can refresh the 10-minute authorization window
  for exports, recovery-code changes, API-key management, and passkey changes.
- Confirm SES production access if needed.
- Run a full send-forward-reply test.
- Monitor SES bounces, complaints, and quotas.
- Keep Docker on loopback behind TLS, preserve container confinement, and
  configure an overwrite-only trusted client-IP header when proxying.
- Back up D1 or the Docker `/data` volume before migrations and do not run old
  and new application versions against the database during an upgrade.
# Authentication hardening

Administrative recovery links and six-digit verification codes are stored only
as domain-separated keyed digests. Links are generation-bound; codes expire in
10 minutes and have persistent attempt and resend limits. Upgrading invalidates
outstanding legacy recovery links/codes and legacy MFA backup-code sets. New MFA
backup codes contain 128 bits of randomness and should be regenerated after the
upgrade.

Administrative recovery validates the encrypted destination, application origin,
and configured outbound-provider prerequisites before replacing recovery state.
If email delivery fails after
issuance, the authenticated admin receives the newly issued link for manual
delivery with `Cache-Control: no-store`. The old state is not restored, since
rolling it back could resurrect consumed credentials or overwrite a concurrent
recovery. Mail-provider acceptance does not guarantee inbox delivery.

Logout revokes every session token presented by the request server-side,
including copied browser cookies and native bearer tokens. Reversible account
deletion also rotates the account authentication generation and revokes MFA,
passkeys, API keys, recovery codes, and pending recovery credentials; restoring
the account does not restore those credentials. Successful recovery likewise
invalidates every recovery-code generation, so copied unused codes cannot retake
the account.
