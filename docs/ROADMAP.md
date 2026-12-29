# Roadmap

Tracked backlog of recommendations from the pre-v1 review (2026-06-10).
Organised by **recommended priority**, most useful work first. Items are
removed when shipped; see CHANGELOG.md for what already landed.

## Recently shipped

- [x] **PGP encryption for forwards.** A public key per inbox, added in the
  dashboard.
- [x] **Ready for more than one user.** Guided first run with a passkey offer,
  one-use invites, limits for public sign-up, and per-user mail controls.
- [x] **Shorter setup.** Setup doctor in the dashboard, a CloudFormation template
  for the AWS side, and an experimental mode without AWS.
- [x] **Mail without AWS on Docker.** Built-in receiving with scanning, external
  gateways, SMTP relays and direct delivery, each chosen separately.
- [x] **Passkey reauthentication for sensitive actions.** Web, iOS, and
  Android clients can refresh the ten-minute fresh-auth window with an
  account- and auth-version-bound passkey assertion. Challenges are tied to
  the requesting channel, canonical origins, and one-use consumption without
  switching the active account.
- [x] **v1.3.0 secure foundations and aliases on demand.** Added native MFA
  and passkey setup, fail-closed destination encryption, migration-safe
  deploys, Docker AASA parity, release gates and artifacts, a minimal Chromium
  alias extension, and operator-defined blocked subdomains.
- [x] **v1.2.1 security and reliability hardening.** Added durable SNS/SES
  delivery claims, account-wide recovery revocation, canonical HTTPS-bound
  native credentials, Android Keystore token protection, trusted Docker proxy
  routing, and transactional pre-listen Docker migrations.

---

## P1: now

- [ ] Request a listing in Bitwarden's forwarder docs now that the
  addy.io-compatible API surface has shipped (see docs/API.md).
- [ ] **Hosted push relay for self-hosters** _(push / self-hosting)_. Let
  self-hosted servers deliver notifications to the **official** App Store / Play
  Store apps without each operator obtaining their own APNs key and Firebase/FCM
  project. The official apps are signed with our bundle id, so only credentials
  tied to that bundle can push to them; a self-hoster's own APNs/FCM project
  can't. Plan: a small first-party relay endpoint (hosted by us) that the
  official apps register against and that self-hosted Workers forward push
  payloads to. Must be:
  - **Opt-in**, off by default, with a clear disclaimer, shown both in the
    **admin portal** (operator enables relaying for the deployment) and in
    **user Settings** (each user consents), that notification metadata
    (e.g. alias address, sender, subject snippet) transits our relay.
  - Authenticated per deployment and rate-limited, carrying the minimum
    metadata needed to render the alert.
  - A drop-in alternative to self-managed `APNS_*` / `FCM_*`: when the relay is
    enabled, the Worker dispatches through it instead of direct APNs/FCM.

## Mail backends & provider flexibility

Outbound mail goes through `worker/src/lib/mail/mail.ts`. **AWS SES** is the default.
Docker can also receive with its built-in stack or an external gateway, and send
through any SMTP relay or straight to recipient MX servers. **Cloudflare Email**
is an experimental option without AWS or Docker. Next, in order:

- [ ] **(P1) Prove Cloudflare Email with real mail.** Run the smoke test in
  `docs/CLOUDFLARE_EMAIL.md` on a real domain, and get Cloudflare's answer on
  whether relaying other people's mail is allowed. Until then it stays
  experimental.
- [ ] **(P2) Dedicated gateway Docker image.** Publish
  `cuttlepost/cuttlepost-gateway` to Docker Hub and GHCR with matching app release
  tags and native amd64/arm64 builds. Include only the SMTP receiver, encrypted
  retry queue, authentication checks, and private relay dependencies; exclude
  the dashboard, Worker, and Miniflare. Give it a gateway default entrypoint
  and update the reference Compose stack and setup docs. Keep pinned Rspamd and
  ClamAV as separate services rather than adding multi-process supervision to
  the gateway image. Verify queue recovery, scanner failures, and authenticated,
  certificate-verified handoff before publication. The current reference stack
  still runs its gateway entrypoint from the app image.
- [ ] **(P2) HTTP sending providers for Cloudflare hosting.** Docker already
  reaches Resend, Mailchimp Transactional, SendGrid, Mailgun and any other relay
  over SMTP. A Worker cannot use port 25, so add HTTP providers as `MailOutbound`
  implementations in `lib/mail/mail.ts`, starting with Resend.
- [ ] **(P3) Inbound via other providers' webhooks** (Resend inbound, Mailgun
  routes, Postmark inbound) for operators already standardised on them.

## P2: next

- [ ] **Bring back `Cc` on replies** _(mail)_. Replies from an alias currently
  drop `Cc`, because each one is delivered to a single correspondent. Support it
  properly:
  - Offer only people already on the thread, and address each through their own
    reverse address, so that Reply All stays behind the alias.
  - Deliver a copy to every person listed, each with its own quota reservation
    and duplicate protection, and keep the first-contact and recipient limits.
  - Never show the user's own destinations, and drop addresses that cannot be
    mapped instead of passing them on.
- [ ] **Try the CloudFormation template on a spare AWS account**, then lint it
  in CI (`cfn-lint`) and add a dead-letter queue for inbound notifications.
- [ ] **More account and mail controls before open sign-up** _(security)_:
  scoped API keys, "sign out everywhere", fresh authentication for more admin
  actions, and a setting for how to treat mail that fails DMARC.
- [ ] **Allow deleting a disabled account without lifting its ban**
  _(multi-user)_, so signing up again does not reset it.
- [ ] **Move Docker to Miniflare v5** and drop the dependency overrides that v4
  needs.
- [ ] **Publish the extension in the Chrome Web Store.**

- [ ] **Account security and recovery health** _(authentication / onboarding)_.
  A Security checklist showing whether the user has a passkey (ideally more
  than one), a recovery username, remaining recovery codes, MFA status, and a
  verified default destination. Recommend two independent ways back into the
  account and warn when codes are exhausted, but do not block normal use or
  imply that a destination inbox alone can recover every account.
- [ ] **Custom Domains (BYOD)** _(product / self-hosting)_. The schema already
  supports non-global, user-owned domains (`domains.user_id`, `is_global = 0`).
  Also moves SES identity creation into the dashboard, cutting manual AWS setup.
  - **AWS SES identities**: when a user adds a domain, the Worker calls SES
    (`CreateEmailIdentity`) to register it and retrieve the verification/DKIM
    DNS records. Needs `ses:CreateEmailIdentity`, `ses:GetEmailIdentity`,
    `ses:DeleteEmailIdentity` on the Worker's IAM user.
  - **Onboarding UI**: a setup wizard showing the required DNS records: MX to
    the SES inbound endpoint, TXT for domain verification, CNAMEs for Easy DKIM.
  - **Verification job**: a "Verify" button (or scheduled cron) that checks SES
    identity status and sets `domains.active = 1`.
  - **Catch-all support**: UI to set a `default_destination` for the custom
    domain, so any address there is received without pre-creating an alias.
  - **Alias generation context**: let the "New Alias" UI pick a verified custom
    domain from a dropdown, not just global system domains.
- [ ] **Share-to-mint-alias** so an alias can be generated from any app
  _(native apps)_.
  - iOS: Share extension.
  - Android: share-target activity.

- [ ] **PGP follow-ups** _(mail / native apps)_. Manage keys in the iOS and Android
  apps, and offer to hide the subject inside the encrypted part.

## P3: later

- [ ] **Optional federated login, when the deployment model warrants it**
  _(authentication / advanced self-hosting or hosted growth)_. **Assessment:
  useful integration, but not a core product goal.** Cuttlepost is
  differentiated by serverless email aliases without a mail stack; federation
  does not improve that path, overlaps with the existing passkey login, adds
  another configuration and availability dependency, and creates substantial
  account-linking and recovery risk. Prioritise mail-provider flexibility,
  easier deployment, custom domains, and in-context alias creation first.
  - Reconsider when organization-scale installations need SSO with an existing
    Authentik, Authelia, Keycloak, Zitadel, or Pocket ID deployment. Implement
    standards-based **OIDC** (not generic OAuth) and keep it opt-in, with local
    passphrase/passkey recovery so provider failure cannot lock out the admin.
  - Treat **social login as a separate hosted-service growth feature**, not a
    self-hosting default. It is valuable only if the official hosted service
    needs lower signup friction; each self-hoster otherwise has to register and
    maintain provider credentials, while users reveal to that provider that
    they use Cuttlepost. If demand justifies it, evaluate in this order:
    1. **Sign in with Apple:** best privacy and native-iOS fit, but requires an
       Apple developer setup and specialised client-secret/key handling.
    2. **Google:** broadest consumer reach and straightforward OIDC, but the
       weakest privacy fit; offer it as a choice, never the only login route.
    3. **Microsoft:** useful if hosted or organization users request it; OIDC
       is standard, but tenant policy needs careful configuration.
    4. **GitHub:** relevant mainly to the developer audience and uses a
       provider-specific OAuth identity flow rather than standard OIDC; defer
       unless usage data shows it would materially improve adoption.
    Do not add all providers speculatively. Ship one only after measuring signup
    abandonment or receiving sustained operator demand, and preserve a provider-
    independent passkey/passphrase path.
  - Start with fresh-authenticated linking to existing accounts. Identify a
    binding only by immutable `(issuer, subject)`; never merge by email, infer
    admin rights from claims, or auto-link the permanent `id = 1` administrator.
    Just-in-time account creation should be a separate, default-off follow-up.
  - Preserve local MFA, `auth_version` revocation, account recovery, and the
    existing native `/app-auth` PKCE handoff. Use Authorization Code + PKCE with
    exact issuer/redirect validation and one-use state/nonce; treat bindings as
    credentials during recovery and deletion. Require focused takeover, replay,
    account-link CSRF, registration-policy, and provider-outage tests.
  - Only after organization-scale adoption, assess required-SSO policies,
    group-based admission, automatic deactivation, or SCIM. External claims
    must never grant admin access or control the permanent administrator.
- [ ] **Session and device controls** _(authentication)_. Start with a simple
  **Sign out everywhere** action backed by the existing `auth_version`
  revocation behavior. Before adding individual-session revocation, assess the
  cost of replacing stateless sessions with durable records; if justified, show
  creation/last-use time and a user-supplied device label without fingerprinting,
  and let users revoke one web/native session. Reconcile this view with existing
  registered push devices so the two lists do not imply false equivalence.
- [ ] **Approve login from an existing device, only if passkeys leave a proven
  usability gap** _(authentication / native apps)_. A QR or short-code flow could
  let an authenticated phone approve a browser, but it duplicates passkey
  cross-device authentication and introduces one-use-code, account-binding, and
  approval-confusion risks. Keep conditional at P3 rather than building it for
  feature parity with other services.
- [ ] **AutoFill integration** so aliases can be generated inside the browser /
  signup forms without opening the app _(native apps)_.
  - iOS: AutoFill credential provider (works in Safari).
  - Android: Autofill service + Credential Manager provider.
- [ ] **Compose-as-alias** from the dashboard with explicit per-send
  confirmation _(product)_. The first-contact gate correctly blocks SMTP-level
  originate; a UI path keeps the anti-spam posture.
- [ ] **Import from SimpleLogin / addy.io CSV:** migration path for switchers
  _(product)_.
- [ ] **Fewer required variables / Docker easy-mode** _(self-hosting)_. Derive
  more values from fewer (extend the pattern where `APNS_TEAM_ID` /
  `APNS_BUNDLE_ID` fall back to `APPLE_APP_ID`), give every non-essential var a
  sane default, and document the Docker path as the canonical "easy mode".
- [ ] **ARC sealing of forwards** instead of header stripping, once an ARC
  library is practical inside Workers _(deliverability)_.
- [ ] **Per-domain deliverability checklist** in the dashboard _(deliverability)_:
  custom MAIL FROM present, DMARC policy, Postmaster/SNDS enrolment status.
- [ ] **Traction** _(growth)_: submit to selfh.st, AlternativeTo and
  awesome-selfhosted; an "Email aliases
  without a mail server" blog post (SES + Workers) to r/selfhosted and Show HN,
  sequenced after the deliverability fixes; a hosted demo with a throwaway login.

## Authentication ideas assessed but not recommended

These are intentionally not backlog items unless the threat model or product
direction changes:

- **Email magic-link login:** makes the destination inbox both the protected
  resource and an authentication authority; inbox compromise would directly
  compromise the alias account.
- **SMS login or recovery:** adds cost, personal-data exposure, delivery
  dependency, and SIM-swap risk for less benefit than passkeys and recovery
  codes.
- **Security questions:** low-entropy, guessable recovery credentials.
- **Automatic account linking by email:** an unsafe trust bridge between
  providers, even when an email claim is marked verified. Use explicit,
  fresh-authenticated linking by immutable provider subject instead.
- **Trusted reverse-proxy identity headers:** easy to misconfigure and a poor fit
  for the primary Cloudflare Worker deployment. Prefer a verified OIDC flow if
  federation eventually becomes justified.
