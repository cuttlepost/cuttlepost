# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[SemVer](https://semver.org/).

## [Unreleased]

## [1.6.1] - 2026-12-29

The cuttlefish comes to life in the phone apps and the dashboard, loading is easier to
see, and signing in with a passkey takes one step less. Dashboard pages also no longer
get stuck on "This page didn't load" after an update.

### Phone Apps

- The cuttlefish logo replaces the envelope icon on the sign-in screen, and sits in the
  top bar of every main screen with the name.
- The cuttlefish pops up when the app opens, blinks, shuts its eyes while you type your
  passphrase and winks once you're in. It stays still if you turned animations off.
- Loading is easier to see: the cuttlefish looks around above a moving bar. If you are
  already signed in, opening the app shows this instead of a flash of the sign-in screen.

### Dashboard

- The cuttlefish sits on the sign-in card and shuts its eyes while you type your
  passphrase. Opening the dashboard shows it above a moving bar instead of a small spinner.
- Signing out works at every address the dashboard is open on. It used to fail with
  "Forbidden" at any address other than `APP_ORIGIN`, such as a preview.
- Once a passkey has worked on a device, the passkey prompt opens by itself the next time
  you open the sign-in page. It stays closed right after you sign out.
- Pages could stay on "This page didn't load" after an update, because the browser had
  saved the wrong file for up to a year. A missing file is now reported as missing.

### Website and Dependencies

- The cuttlefish on the website is animated too.
- The dashboard fonts and the Docker mail libraries (Nodemailer and smtp-server) are
  updated.

### Upgrade Notes

- There are no database migrations and no new environment settings.
- **Cloudflare:** the `assets` block in `wrangler.jsonc` has a new `binding`, and
  `not_found_handling` is now `none`. If you keep your own copy of the file, change both
  together, or links such as `/recover` stop opening the dashboard.
- If a page still says "This page didn't load" after the update, clear the site data for
  your dashboard address once and sign in again. Your passkeys stay.
- The browser extension works as before. Only its version number changed.

## [1.6.0] - 2026-12-29

HideMyEmail is now called Cuttlepost, with a cuttlefish as its logo. The hosted app and
the website have new addresses, and signing in and out is quicker. If you run your own
server, read the upgrade notes before you update.

### New Name and Addresses

- The hosted app is now at <https://app.cuttlepost.com>, and the old address forwards to
  it. Sign in again with your passphrase, then add your passkeys again in **Settings**,
  because a passkey only works at the address it was made for. Update the phone apps to
  use passkeys there. Your aliases, API keys and the browser extension keep working.
- The website is now <https://cuttlepost.com> and the source code is at
  <https://github.com/cuttlepost/cuttlepost>. The old addresses forward to them.
- Service emails now come from "Cuttlepost", and the "via" sender name format says
  "via Cuttlepost". Change any mail filter that looks for the old name.
- Forwarded mail now carries `X-Cuttlepost-` headers instead of `X-HideMyEmail-`. Change
  any mail filter that looks for them.
- The files attached to a release now start with `Cuttlepost-`.

### Signing In and Out

- The sign-in page offers your saved passkey in the passphrase field, in browsers that
  support it. The "Use a passkey" button still works.
- Signing out of the dashboard is faster, most of all in Chrome and Edge.

### Browser Extension

- A new [guide](https://cuttlepost.com/browser-extension/) explains how to install, connect and update the
  extension by hand.
- The setup screen now says that creating an alias from a page saves the site's name as
  the alias description.

### Privacy and Contact

- The hosted app has a [privacy policy](https://cuttlepost.com/privacy/) and [terms](https://cuttlepost.com/terms/).
- The website has a contact form. Its messages go to the admin's inbox without showing
  that address to anyone. Set **Contact Form URL** in Admin to use it.
- The inbox confirmation page and service emails no longer load fonts from Google.

### Fixed

- The setup doctor no longer reports a problem with the SES receipt rule when another
  instance's rule uses the same bucket and comes first.

### Upgrade Notes

- Back up D1, or the Docker `/data` volume and `DESTINATION_ENCRYPTION_KEY`.
  Migration `0039_rename_via_format.sql` updates one saved setting, if you use it. The
  deploy script and Docker apply it for you.
- **Before you upgrade on Cloudflare:** the example `wrangler.jsonc` now uses the name
  `my-cuttlepost`. Set `name` and `database_name` back to `my-hidemyemail` before you
  deploy, or you get a second, empty instance.
- **AWS:** the template is now `infra/aws/cuttlepost.yaml`. Keep using your own stack name
  when you update a stack.
- **Docker:** `X-HideMyEmail-Client-IP` and `X-HideMyEmail-Gateway-Result` still work next
  to their `X-Cuttlepost-` names. If you run the separate gateway, upgrade the app first.
  The container is now called `cuttlepost`. `S3_INBOUND_BUCKET` no longer has a default.
- Images on GHCR are now published as `ghcr.io/cuttlepost/cuttlepost`. If your `.env`
  sets `IMAGE` to the old GHCR name, change it.
- The Docker Hub image, the Docker data volume and the phone app IDs keep the old name,
  so your data and sign-ins stay where they are.
- New domains are verified with a `_cuttlepost` TXT record. Domains you verified with
  `_hidemyemail` stay verified.

## [1.5.1] - 2026-12-28

HideMyEmail 1.5.1 makes the dashboard much faster to open and use, most of all when
the database is far from you. It also adds optional PGP encryption for the mail
forwarded to you.

### A Faster Dashboard

- The sign-in page appears straight away. It used to wait for two answers from the
  server first.
- The dashboard opens on "Sign in" instead of "Create account". Invite links still
  go to sign-up.
- Pages show the data they already have and refresh it behind the scenes. The other
  tabs are prepared after you sign in.
- The API makes far fewer trips to the database. On the hosted app, which now also
  runs next to its database, common requests went from 0.9 to 2.3 seconds down to
  about 0.1.
- After you confirm a passkey, the button says "Signing in" instead of "Waiting for
  your device".

### PGP Encryption

- Add your PGP public key to an inbox on the Destinations page, and everything
  forwarded there is encrypted with it, attachments included. The sender, subject
  and date stay readable, and replies you send are not encrypted.
- You need a mail app that supports PGP. Outlook and Apple Mail on phones do not.
- This is new and has only been tested with GnuPG, so send yourself a test message
  before you rely on it.
- If mail cannot be encrypted it is not sent, and the log shows `pgp_failed`.
- Inline action buttons no longer break mail that the sender encrypted with PGP.

### Website and Dependencies

- The website and docs moved to [www.hidemyemail.dev](https://www.hidemyemail.dev/).
  Old links redirect there.
- The landing page is tidier and lists PGP encryption.
- Hono, Nodemailer, the mail parser and the build tools are updated.

### Upgrade Notes

- Back up D1, or the Docker `/data` volume and `DESTINATION_ENCRYPTION_KEY`.
  Migration `0038_destination_pgp.sql` adds one empty column. The deploy script and
  Docker apply it for you.
- There are no new settings, and nothing changes for inboxes without a key.
- Optional, on Cloudflare: run the API next to your database too. See "If the
  dashboard feels slow" in `docs/TROUBLESHOOTING.md`.

## [1.5.0] - 2026-12-28

HideMyEmail 1.5.0 makes it practical to share a server with other people. New
users get a guided first run, admins get invite links and sign-up limits, and
setting up your own server takes far fewer steps. Docker can now receive and send
mail without AWS. Replies also reveal less about you, so please upgrade if you
answer mail from your aliases.

### A Guided First Run

- A short checklist helps new accounts add an inbox, confirm it, create an alias
  and try it out.
- Sign-up lets you copy or download your passphrase and recovery codes, reminds
  you until that is done, and offers to add a passkey.
- The dashboard opens on Aliases, where one click makes a new one. Aliases can
  also be searched by label.
- Account recovery has labelled fields and says what to do if you never set a
  username.
- Error messages say what went wrong and what to do next.

### Invites and Limits for Shared Servers

- Admins can create one-use invite links that last 1, 7 or 30 days. They work
  while public registration is off.
- New limits cover daily sign-ups, inboxes per account, verification emails, and
  hourly mail per user. `docs/CONFIGURATION.md` lists the defaults, and `-1`
  turns a limit off. The operator is exempt.
- Admins can see each user's mail activity and stop one user's mail. Turning off
  a user's login now stops their mail too.
- Terms, privacy and support links can be shown to visitors.
- An address that bounced permanently or reported mail as spam can only be
  cleared by an admin, even after it is removed and added again.
- Names such as `admin`, `postmaster` and `support` are reserved for the operator
  on shared domains. Existing aliases keep working.

### Easier Setup

- A CloudFormation template creates the AWS resources, and
  `npm run setup -- --stack` reads its outputs, so nothing is copied by hand.
- The setup doctor in Admin checks your configuration, AWS, DNS and recent mail,
  and says how to fix what is wrong.
- The doctor also detects two mistakes caused by the old manual AWS guide, which
  rejected mail over 150 KB and missed subdomains.
- Admin settings are grouped, with section links and a save bar that stays in
  view.
- The Deploy button is gone from the README because it could not finish the setup.

### Mail Without AWS

- Docker can receive mail on port 25, with an encrypted retry queue, SPF, DKIM
  and DMARC checks, and Rspamd and ClamAV scanning.
- Docker can send through any SMTP provider, or directly to the recipient's mail
  server with DKIM signing and MTA-STS. Receiving and sending are separate
  choices.
- `docs/MAIL_PROVIDERS.md` has recipes for Resend, Mailchimp Transactional,
  SendGrid and Mailgun, plus a reference mail gateway for Compose.
- Experimental: a server on Cloudflare can receive through Email Routing and send
  through Email Service. This has not been tested with real mail yet. See
  `docs/CLOUDFLARE_EMAIL.md`.

### More Reliable Mail

- Mail addressed to several aliases at once now reaches each of them.
- Names and subjects with accents or non-Latin letters survive forwarding.
- Mail that can't be sent because no provider is set up is retried instead of
  being marked as delivered.
- Malformed mail is logged once instead of being retried for days, and mail that
  comes back to the same alias is stopped.
- Copying works over plain HTTP, dialogs keep keyboard focus, and Admin fits on
  narrow screens.

### Security and Privacy

- Replies now carry only the headers needed to show and thread them. In earlier
  versions, details added by your mail app or mail provider could be passed on to
  the person you answered and could identify your real mailbox. Replies sent
  before upgrading can't be changed.
- Replies no longer carry `Cc`. They were only ever delivered to one person, so
  the line was misleading and could show other people's addresses.
- You can only reply to someone whose earlier mail to the alias passed SPF or
  DMARC. Existing contacts are kept.
- Forwarded mail drops headers that would send your answer around the alias, and
  headers that mail services treat as commands.
- Only confirmed inboxes receive mail or recovery codes.
- Changing mail settings asks for your passphrase or passkey again, and saving
  hidden values back no longer overwrites the stored SES secret.
- Other users on a server can no longer see where the operator's shared domains
  deliver mail.
- Links in emails use `APP_ORIGIN` when it is set, and data exports no longer include
  tokens for unconfirmed inboxes.
- MX and SPF checks compare whole names, so look-alike names are rejected.
- IPv6 visitors are rate limited per /64 network, and expired rate-limit rows are
  deleted daily.
- The mail parser, Hono, Wrangler, Vite, Sharp, Undici, Devalue and Astro are
  updated to patched versions.

### Website and Contributing

- The project has a landing page, a contributing guide, issue forms, and private
  vulnerability reporting.
- The comparison with other alias services has been corrected.

### Upgrade Notes

- Back up D1, or the Docker `/data` volume and `DESTINATION_ENCRYPTION_KEY`.
  Migrations `0035_abuse_controls.sql`, `0036_invites.sql` and
  `0037_blank_setting_fallback.sql` are applied by the deploy script and by Docker
  at startup.
- Set `APP_ORIGIN`. Invites do not work without it.
- Before upgrading, run
  `SELECT id, user_id FROM destinations WHERE is_default = 1 AND verified_at IS NULL`.
  Those inboxes stop receiving mail until they are confirmed.
- Review the **Email** switch of users you disabled earlier.
- SES stays the default, so existing installs need no mail changes. A mail
  setting saved as blank in Admin now switches the environment value off.
  Migration `0037` keeps the old meaning for AWS settings that are already blank.
- On Docker, restart after changing mail settings in Admin, and recreate the
  container after changing `.env`.
- `worker/wrangler.example.jsonc` is replaced by the `wrangler.jsonc` in the
  repository root.

## [1.4.2] — 2026-09-28

HideMyEmail 1.4.2 is a maintenance release that refreshes application and
documentation dependencies and updates Sharp to address published libheif
vulnerabilities.

### Changed

- Updated Worker, dashboard, Chromium extension, and documentation dependencies,
  including Hono, SimpleWebAuthn, PostalMime, Wrangler, Lucide, Vite, Vitest,
  Astro, and Starlight.
- Simplified contribution and release automation around short-lived branches
  that target `main` directly, removing the duplicate `dev` promotion step.

### Security

- Updated Sharp to 0.35.4 in the Worker and Docker dependency trees to address
  published high-severity libheif vulnerabilities.

### Upgrade Notes

- No database migrations or configuration changes are required.

## [1.4.1] — 2026-09-15

HideMyEmail 1.4.1 is a maintenance release that moves the supported Node.js
and container runtime to Node.js 24 LTS and refreshes application and
documentation dependencies.

### Changed

- Docker images now build and run on Node.js 24. Development, CI, release,
  and documentation builds use the same Node.js 24 baseline.
- Updated Worker, dashboard, Chromium extension, and documentation dependencies,
  including Hono, React, Astro, Vite, Vitest, Wrangler, and SVGO.
- Added the official TestFlight beta link to the project and iOS documentation.
- Updated GitHub Pages and TestFlight workflow actions to Node.js 24-based
  releases.

### Upgrade Notes

- No database migrations or configuration changes are required.
- Source-based and Docker development environments now require Node.js 24 or
  newer. Docker operators should pull or rebuild the v1.4.1 image before
  restarting the service.

## [1.4.0] — 2026-09-07

HideMyEmail 1.4.0 adds an alias manager and click-to-fill controls to the
Chromium extension, brings in-place security confirmation to all official
clients, and strengthens account recovery, session revocation, and MFA replay
protection.

### Added

- Dashboard, iOS, and Android passphrase sign-in can now use an account-bound
  registered passkey instead of a TOTP or backup code when MFA is enabled.
- Chromium extension v1.4.0 can search, copy, activate, deactivate, and delete
  aliases from a new manager tab. Alias creation now supports random, UUID,
  and custom local parts plus optional descriptions, and the popup can select
  which verified destination receives each new alias's mail.
- Focused email fields on web pages now show a HideMyEmail button that can
  generate and fill an alias after an explicit click. Detection uses semantic
  field attributes and conservative email-label matching; the extension never
  submits the form automatically. Inline-created aliases use the page hostname
  (and no other page URL or content) as their server-visible description, and
  users can choose which verified destination receives the alias's mail.
- MFA can now be disabled and MFA backup codes regenerated by confirming with
  a passkey in the dashboard and the official iOS and Android apps. Passkey
  confirmation is bound to the current account and selected action, and can be
  used only once; authenticator and backup-code confirmation remain available.
- The dashboard and official iOS and Android apps now confirm sensitive
  Settings actions in place when the 10-minute authorization window expires.
  Users can use their passphrase plus enabled MFA or an account-bound passkey;
  the interrupted operation is retried once without signing out or replacing
  the seven-day session.

### Changed

- iOS builds from `dev` can now be uploaded to TestFlight on demand through
  GitHub Actions, while iOS changes on `main` continue to upload automatically.
  Branch builds use the project marketing version and a globally unique CI
  build number; tagged releases continue to derive their version from the tag.
- Chromium extension v1.4.0 now matches the native app and dashboard branding
  with local product fonts, the app envelope icon, and a clearer connected
  alias generator and setup flow. New connections default to
  `https://app.hidemyemail.dev` while self-hosted deployments remain supported.
  The toolbar icon and popup surface now have rounded outer corners, and the
  popup only shows the custom alias format for domains whose policy permits
  chosen local parts.

### Fixed

- Extension autofill recognizes French, Japanese, Spanish, Italian, Dutch,
  and Swedish email labels and multi-ID `aria-labelledby` labels, including
  labels in open shadow roots. Selected matching rules and regression cases
  are adapted from DuckDuckGo Autofill with Apache-2.0 notices in the ZIP.
- Search, filter, subject, and verification-code controls no longer receive
  alias suggestions merely because their metadata mentions email. Focused
  fields are rechecked when accessible labels or roles change. Web-component
  hosts no longer incorrectly hide the autofill button as an overlay collision.
- Extension autofill preserves a field edited while alias generation is pending,
  notifies form listeners across shadow-DOM boundaries, and cancels pending fills
  when keyboard focus leaves the chooser. A canceled fill does not delete an
  alias that the server has already created; it remains in the alias manager.
- The iOS MFA setup screen now renders its QR code correctly in dark mode
  instead of showing an oversized blank area.
- Inline alias controls now dynamically move away from Bitwarden and 1Password,
  including controls isolated behind closed shadow UI, while using the trailing
  edge when no other autofill control is present. They stay hidden when a field
  is too narrow to fit separately.

### Security

- Hardened administrative account recovery with hashed, generation-bound
  links and codes, persistent attempt/resend limits, and atomic credential
  revocation. Upgrading invalidates outstanding recovery links/codes.
- MFA backup codes now contain 128 bits of entropy. Existing shorter MFA backup
  code sets are invalidated on upgrade and must be regenerated. TOTP time steps
  are consumed atomically to prevent concurrent login and reauthentication replay.
- Logout now revokes the exact server-side session (including copied cookies or
  native bearer tokens), and account deletion rotates sessions and revokes MFA,
  passkeys, API keys, recovery codes, and pending recovery credentials so
  restore cannot resurrect them.
- Account data exports are now explicitly marked private and non-cacheable.
- Dashboard requests bind to the account loaded in that tab. If another tab
  changes the signed-in account, the server rejects mismatched requests rather
  than exporting or changing the new account's security settings.
- Administrative recovery validates email configuration before replacing an
  existing link. If delivery fails after issuance, the admin receives a
  non-cacheable manual recovery link instead of a false delivery confirmation.
- Updated Docker's HTTP client dependency and the documentation build's YAML
  and identifier dependencies to address published security advisories.
- Password-authenticated MFA login challenges are now random, one-use
  artifacts. TOTP, backup-code, and passkey completion compete for the same
  durable claim, preventing a captured challenge from minting multiple sessions
  while keeping independent simultaneous login attempts separate.
- General passkey reauthentication challenges are bound to the current account,
  authentication version, and web/native channel, restricted to that account's
  registered credentials, and consumed once. Web completion refreshes only the
  HttpOnly fresh-auth cookie, while native completion refreshes only its
  memory-held fresh-auth token.
- Passkey assertion counters now use compare-and-swap finalization across login,
  MFA confirmation, and fresh authentication so concurrent assertions cannot
  both advance the same positive authenticator counter.
- Completing MFA enrollment now rechecks fresh authentication before enabling
  the factor; clients discard the submitted setup code and ask for a new one if
  the authorization window expires during enrollment.
- Browser field integration requires install-time access to HTTP and HTTPS
  pages. Page code receives no API key or alias inventory: a trusted extension
  service worker owns authenticated API calls, while the content script reads
  only candidate field metadata and geometry and fills only after user action.

### Upgrade Notes

- Back up D1 or the Docker `/data` volume before upgrading. Apply migration
  `0034_auth_hardening.sql` before serving the new Worker; the deployment script
  and Docker startup apply migrations automatically. Do not run old and new
  versions against the same database during the upgrade.
- Migration 0034 invalidates pending administrative recovery links/codes and
  existing MFA backup-code sets. Issue replacement recovery links as needed,
  and ask MFA users to regenerate and save their backup codes. Authenticator
  enrollment, passkeys, and self-service recovery codes are not cleared by this
  migration.
- No new environment variables or configuration settings are required. Keep
  canonical `APP_ORIGIN` and SES sending credentials configured for recovery.
- The extension now requests HTTP/HTTPS page access for click-to-fill. Review
  and accept the updated permissions when installing or updating it.
- Repository branch and historical tag commit IDs were rewritten to remove
  commit-message metadata; historical source trees and published assets are
  unchanged. Contributors should re-clone or carefully resync rather than merge
  old history back. Existing container and application installations are not
  affected by this repository-only change.

## [1.3.0] — 2026-07-27

HideMyEmail 1.3.0 brings secure MFA and passkey setup to both mobile apps,
adds aliases on demand through a minimal Chromium extension, and hardens
encryption, deployment, and release safety for every installation.

### Added

- iOS and Android Settings now support the full TOTP MFA lifecycle, including
  locally rendered setup QR codes, manual secrets, one-time backup codes,
  regeneration, and disable. Sensitive changes use inline fresh
  reauthentication without persisting the short-lived credential.
- The official associated iOS and Android apps can enroll and manage passkeys
  natively. Other server origins use a short-lived authenticated browser
  handoff with an explicit confirmation step; bearer tokens are never placed in
  browser URLs or exposed to page JavaScript.
- Added a minimal Chromium Manifest V3 popup that creates aliases through the
  existing API and copies them to the clipboard. It uses a dedicated locally
  stored `hme_` API key and requests runtime access only to the chosen server
  host and scheme. A non-default port remains part of the API endpoint, while
  Chrome's host match permission is host-scoped.
- Operators can optionally reserve exact personal-subdomain labels with
  `BLOCKED_SUBDOMAINS`. Reservations affect only new claims; existing
  subdomains continue to work. Blank or unset configuration reserves common
  infrastructure labels including `admin`, `api`, `www`, and `dev`; a nonblank
  operator list replaces those defaults.

### Security

- Destination encryption now fails closed when
  `DESTINATION_ENCRYPTION_KEY` is missing, invalid Base64, noncanonical, or
  not exactly 32 bytes. The Worker no longer falls back to plaintext hashing
  or writes, and Docker rejects invalid configuration before listening.
- Hardened release and deployment safety: manual Worker production deploys
  apply remote D1 migrations before Worker publication, while Docker applies
  local migrations transactionally at container startup before the service
  listens. Docker serves AASA through the Worker first, and the release gate
  validates an immutable tag on `main`, synchronized versions, an increasing
  Android version code, and curated notes. Publication waits for the APK,
  extension ZIP, TestFlight, and GHCR/Docker Hub images before creating the
  GitHub release.

### Changed

- `npm run deploy` now applies production D1 migrations before publishing the
  Worker and retains Wrangler's migration retry behavior.
- Personal-subdomain creation now rejects malformed JSON, incorrect body field
  types, invalid positive-integer base-domain IDs, and invalid DNS labels
  instead of silently removing invalid label characters.
- Chromium extension builds now produce a deterministic ZIP, with matching CI
  and release checks.

### Fixed

- Native MFA disable now asks for a new operation code after fresh
  reauthentication, avoiding replay of a backup code consumed while confirming
  the user's identity.
- iOS security handoffs now canonicalize bracketed IPv6 origins and reject the
  handoff unless both configured and returned origins normalize successfully.
- Android now displays failed reauthentication messages inside the open
  confirmation dialog.
- Native MFA setup and management dialogs now display rejected-code errors
  without requiring users to dismiss the active modal.
- Docker now ignores SQL comments when splitting migration files, so comment
  text containing semicolons cannot break startup migrations.
- Restored the Android application-only view-model constructor required by the
  platform's default factory, preventing startup failure.

### Docs

- Kept the API reference directly discoverable from the generated docs
  navigation.

### Upgrade Notes

- Before upgrading, back up D1 and the existing encryption key. Continue only
  if every deployment used that same preserved `DESTINATION_ENCRYPTION_KEY`,
  in canonical Base64 form decoding to exactly 32 bytes. There is no D1 schema
  migration for installations that pass this preflight.
- Never generate, replace, or rotate the key to satisfy this check. Different
  valid bytes cannot decrypt destinations, MFA secrets, or DB-stored SES
  credentials and also produce incompatible destination hashes. A
  noncanonical encoding may be canonicalized only after proving it represents
  the exact same 32 bytes; new bytes are a key rotation.
- If data was stored while the key was missing or decoded to 16/24 bytes, or if
  the key is unknown, unavailable, or its provenance is uncertain, do not
  upgrade. Stay on v1.2.1: v1.3 does not migrate unsupported configurations.
- `npm run deploy` now applies remote D1 migrations before Worker publication
  and uses Wrangler's normal retry behavior.
- `BLOCKED_SUBDOMAINS` is optional. Blank or unset values reserve common
  infrastructure labels by default. A nonblank exact comma-separated list
  replaces those defaults, affects only new personal-subdomain claims, and
  fails closed when malformed.
- Native Android passkey enrollment requires `ANDROID_APP_ORIGINS` containing
  the release signing-certificate APK origin. Verify the generated
  `/.well-known/assetlinks.json` response before release. Self-hosted app
  origins use the authenticated browser handoff and need no association.
- The Chromium extension requires one dedicated `hme_` API key, stored locally,
  and runtime access to the chosen server host and scheme. A non-default port
  remains in the API endpoint, but Chrome's host match permission is
  host-scoped. This release provides a deterministic extension ZIP but does not
  claim publication in a browser extension store.

## [1.2.1] — 2026-07-26

### Security

- Bound WebAuthn to canonical `APP_ORIGIN`, made authentication admission and
  MFA backup-code use concurrency-safe, and added one-time consumption for
  passkey challenges and native app-auth codes.
- Account recovery now revokes sessions, fresh-auth credentials, MFA,
  passkeys, and API keys. Existing password records transparently gain a
  random per-user verifier after successful login.
- Added durable SNS/SES delivery claims, bounded ingress, atomic mail-quota
  reservations, ownership-fenced retries, and an in-flight SES send fence via
  migrations `0031` through `0033`.
- Bound iOS and Android bearer credentials to canonical server origins,
  encrypted Android tokens with Android Keystore, and rejected stale auth or
  API results after server changes and sign-out.
- Hardened the Docker proxy boundary, transactional pre-listen migrations,
  container confinement, release-secret gates, and GitHub Action pinning.

### Changed

- Native web sign-in now returns its one-time PKCE code through a fixed
  `hidemyemail://auth` redirect instead of exposing the code to dashboard
  JavaScript.
- Docker publishes to loopback by default. Public deployments must use a TLS
  reverse proxy that follows the documented trusted client-IP contract.
- Users with legacy mobile credentials that lack a trustworthy server-origin
  binding must sign in once after upgrading.

### Fixed

- Retained retryability when an S3 error response exceeds the bounded response
  body limit.
- Accepted canonical IPv6 loopback origins in the Android app.

### Upgrade Notes

- Back up the database before upgrading. Cloudflare deployments must apply
  migrations `0029` through `0033` before deploying the new Worker. Docker
  applies them transactionally before listening for traffic.
- Migration `0029` invalidates legacy low-entropy recovery codes. Users who are
  already locked out must recover before the migration; signed-in users should
  generate and securely store a new recovery-code set after upgrading.
- Set `APP_ORIGIN` to the exact browser-visible HTTPS origin before using
  passkeys. Configure exact `SNS_INBOUND_TOPIC_ARN` and
  `SNS_ALLOWED_TOPIC_ARN` values; the obsolete `SNS_SECRET` is not used.
- Docker now publishes on loopback. Public deployments require a TLS reverse
  proxy that overwrites `X-HideMyEmail-Client-IP`; list only that proxy's exact
  peer addresses in `TRUSTED_PROXY_IPS`.
- Legacy iOS and Android sessions without a trustworthy origin binding are
  discarded, so affected users must sign in again once after upgrading.

## [1.2.0] — 2026-07-22

### Added

- **Identifier reservations.** Deleted alias addresses and personal subdomains
  remain tied to their original owner, preventing another account from claiming
  an identifier that may still receive trusted mail. Migration
  `0028_identifier_reservations.sql` backfills identifiers present during the
  upgrade; identifiers deleted before the upgrade cannot be recovered.
- Pending destination verification emails can now be resent from the
  dashboard, with cooldown and expiry handling to prevent abuse.
- Domain rows link directly to their configured destination in the dashboard.

### Changed

- The dashboard now works better on phones and tablets, with responsive
  navigation, larger touch targets, URL-backed section state, accessible skip
  navigation, reduced-motion support, and clearer expandable help.
- Effective inherited subdomain policies are shown consistently across the
  dashboard, iOS, and Android apps.
- Dashboard fonts are self-hosted; hashed assets receive immutable cache
  headers and the Content Security Policy no longer needs Google Fonts.
- Updated Worker, dashboard, and Docker dependencies, including Hono, Wrangler,
  Miniflare, Vite, Vitest, and TypeScript.

### Fixed

- Disabled registration no longer appears available on the login screen.
- Destination verification messages safely encode display names and addresses
  containing MIME-sensitive characters.
- Identifier conflicts no longer reveal whether another account reserved the
  requested alias or subdomain.
- D1 identifier reservations use atomic batches instead of triggers, avoiding
  Cloudflare's remote migration parser limitation while preserving ownership
  guarantees.
- Android release APK filenames now include the release version.
- Docker release tags build the exact tagged commit instead of depending on a
  pre-existing commit image.

## [1.1.1] — 2026-07-11

### Security

- Upgraded Astro to 7.0.7, Starlight to 0.41.3, and esbuild to 0.28.1 to resolve
  the documentation website's known dependency alerts; added its lockfile for
  reproducible installs and moved docs CI to Node.js 22.

### Fixed

- TestFlight builds now derive their marketing version from the release tag,
  use a unique CI build number, and fail when Apple's upload tool reports an
  error despite returning a successful exit code.
- Updated Starlight social-link configuration for its current schema.

### Docs

- Added roadmap items for deleted identifier safety and clearer inherited
  settings.

## [1.1.0] — 2026-07-11

### Added

- **addy.io-compatible API** (`/api/v1`) for alias generation. Point
  Bitwarden's username generator (or any addy.io client) at your instance
  with a per-user API key from **Settings → API Keys** — keys are shown
  once, stored hashed (`0027_api_keys`), fresh-auth-gated to create/revoke,
  and revocable per key. Covers token details, domain options, alias
  create/list/get/delete, and activate/deactivate. See
  [docs/API.md](docs/API.md).
- **API Keys screen in the iOS and Android apps** (Settings ▸ API Keys),
  mirroring the dashboard card: create a key (shown once, copyable), list
  keys with prefix and last-used date, and revoke — against the same
  fresh-auth-gated `/api/settings/api-keys` endpoints.
- **One-shot setup script** (`cd worker && npm run setup`): generates
  `SESSION_SECRET`, `ACTION_SECRET`, and a correctly-formatted
  `DESTINATION_ENCRYPTION_KEY`, hashes the admin passphrase, prompts for the
  optional AWS credentials, and pushes everything via `wrangler secret put`
  in one interactive pass (`--print` emits `KEY=VALUE` lines for the Docker
  `.env` instead).
- **Push notifications (iOS + Android).** Native alerts for the events your
  inbox can't show you: **blocked** mail and destinations **paused** after
  bounces/complaints (on by default), plus opt-in **forward** and
  **reply-receipt** alerts. The Worker dispatch routes per device platform —
  **APNs** for iOS, **FCM HTTP v1** for Android — over a shared `push_devices`
  table (per-device opt-ins) and guarded `GET/POST/PATCH/DELETE
  /api/push/devices` endpoints, with a Settings ▸ Notifications panel in both
  apps.
  - iOS: configure `APNS_KEY_ID` / `APNS_AUTH_KEY` (+ team/bundle, derived from
    `APPLE_APP_ID`).
  - Android: configure `FCM_SERVICE_ACCOUNT` (a Firebase service-account JSON)
    and drop a `google-services.json` into `android/app/`.
  - Each transport is independent and a **no-op when unconfigured**, so
    registration works before push is set up and one platform can ship without
    the other.

### Changed

- **Account export is now complete:** the JSON export also includes MFA
  status, registered passkeys, the reverse-alias map, notification
  preferences, and per-device push registrations.
- **Durable contacts store for the reply gate.** First-contact correspondents
  are recorded in a dedicated table (`0026_contacts`) and events now have a
  retention policy, so the first-contact gate survives event pruning instead
  of relying on an unbounded events log.
- **Unified global rate limit.** `rate_limit_global` is now enforced
  consistently across both the inbound forwarding and reply paths.

### Security

- Bumped `undici` to 7.28.0 and applied routine npm dependency updates across
  the worker, dashboard, and docker images; Dependabot now also tracks
  `/docker`.

### Fixed

- Secret-generation docs and `docker/gen-secrets.sh` produced a broken
  `DESTINATION_ENCRYPTION_KEY`: the Worker decodes it as base64 and AES-256
  needs exactly 32 bytes, so the documented `openssl rand -hex 32` value
  failed key import at runtime. Now generated as `openssl rand -base64 32`,
  and the Docker host also passes `ACTION_SECRET` through.
- iOS: keep the iPad `PortraitUpsideDown` orientation across `xcodegen`
  regenerations (required for App Store iPad submissions).
- Hardened `POST /api/push/test`: prunes devices on an APNs `410`, adds a
  send cooldown, and reads `APNS_HOST` / `APNS_KEY_ID` per environment.
- Docker image purges stale build state at startup; the release-retag step
  now fails loudly instead of silently falling back to `:main`.

### Docs / CI

- Added the Astro Starlight documentation website, generated from repository
  documentation and published through GitHub Pages.
- Added a native [Android app README](android/README.md) and moved the iOS
  roadmap into the shared [`docs/ROADMAP.md`](docs/ROADMAP.md), kept at parity
  across iOS and Android.
- TestFlight marketing version and build number are now derived dynamically
  from the release git tag; silenced the Node 20 CI warning.

## [1.0.2] — 2026-06-14

### Added

- **Automated mobile deployment pipeline.** CI builds a signed release Android
  APK (decrypting an encrypted PKCS12 keystore) and attaches it to the GitHub
  Release, and packages the iOS app with `xcodegen` / `xcodebuild`, signs it
  with the Apple Distribution certificate, and uploads the `.ipa` to TestFlight
  via the App Store Connect API.

### Fixed

- Gradle keystore decryption for PKCS12 keystores — the key password was
  previously ignored, failing the signed release build.

## [1.0.1] — 2026-06-14

### Changed

- Unified the visual design and interaction patterns across the Domains and
  Aliases pages; added inline editing for alias labels and destinations;
  standardized full-width page layouts and removed redundant "Type" columns;
  renamed **Blocks → Rules** across the dashboard.

### Security

- Overrode the `esbuild` version to clear a Dependabot alert; enabled CodeQL
  advanced setup and fixed `sync-dev` workflow permissions.

### Fixed

- Set the `APPLE_APP_ID` environment variable so the AASA file serves passkey
  associations correctly to iOS devices.

### Docs

- Documented post-v1 custom-domains (BYOD) support on the roadmap; routine
  dependency bumps.

## [1.0.0] — 2026-06-13

### Added

- **Spam/virus verdict handling.** SES receipt verdicts now gate inbound
  forwards. Admin-configurable: `spam_verdict_action` (forward / flag /
  drop, default flag → `X-Spam-Flag: YES`) and `virus_verdict_action`
  (default drop). Forwarded junk no longer burns your domain's sender
  reputation.
- **Account restore.** `POST /api/restore` cancels a pending account
  deletion during the 7-day grace window (passphrase-authenticated,
  rate-limited); the login page offers it automatically.
- **Destination suppression** on hard bounces and complaints, with a
  soft-bounce threshold, admin suppression dashboard, user self-serve
  unsuppress for soft pauses, and email notifications that fall back to
  another verified destination when the default itself is suppressed.
- **Per-subdomain policies** (catch-all, inline actions, default
  destination) and **scoped block/allow sender rules** (user-wide /
  subdomain / alias, with allowlist mode).
- **Account data export** (JSON, decrypted destinations) and
  **account deletion** with 7-day tombstone + scheduled hard purge.
- **RFC 8058 one-click unsubscribe** over HTTPS (POST-only state change;
  GET shows a confirmation page).
- **Reply abuse controls:** first-contact gate, per-alias reply rate
  limit, distinct-recipient cap with 24h auto-mute.
- Events table indexes for the rate-limit and reply-gate scans.

### Changed

- **`unsubscribe_header_mode` defaults to `bulk_only`:** our
  List-Unsubscribe header (which one-click-disables the alias) is now only
  added to forwards whose original message already carried List-Unsubscribe
  or `Precedence: bulk/list`. Person-to-person forwards no longer carry
  bulk-mail markers. Set to `always` in Admin → Settings for the old
  behavior.
- **Fresh-auth required for account export and deletion** (same gate as
  MFA changes). A long-lived session cookie alone can no longer download
  the plaintext export or delete the account — log out and back in if
  prompted.
- Forwarding metadata headers renamed to `X-HideMyEmail-*`; original
  `Authentication-Results` is re-emitted as
  `X-HideMyEmail-Authentication-Results`.
- Outlook deliverability improvements; deliverability guidance (custom
  MAIL FROM, warm-up) documented in `docs/AWS_SES_SETUP.md`.

### Fixed

- Tombstoned accounts now consistently blocked across login and API while
  restorable via `/api/restore`.
- Hard suppression of the default destination no longer fails silently —
  the notice goes to another verified destination when one exists.
- Duplicate `List-Unsubscribe` headers in the inline-actions forwarding
  path.

## [0.9.2] — 2026-05-28

Pre-v1 baseline: core alias forwarding, reply-from-alias, MFA + passkeys,
admin settings, Docker self-host, Cloudflare Workers deploy.

[Unreleased]: https://github.com/cuttlepost/cuttlepost/compare/v1.6.1...HEAD
[1.6.1]: https://github.com/cuttlepost/cuttlepost/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/cuttlepost/cuttlepost/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/cuttlepost/cuttlepost/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/cuttlepost/cuttlepost/compare/v1.4.2...v1.5.0
[1.4.2]: https://github.com/cuttlepost/cuttlepost/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/cuttlepost/cuttlepost/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/cuttlepost/cuttlepost/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/cuttlepost/cuttlepost/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/cuttlepost/cuttlepost/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/cuttlepost/cuttlepost/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/cuttlepost/cuttlepost/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/cuttlepost/cuttlepost/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/cuttlepost/cuttlepost/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/cuttlepost/cuttlepost/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/cuttlepost/cuttlepost/compare/v0.9.2...v1.0.0
[0.9.2]: https://github.com/cuttlepost/cuttlepost/releases/tag/v0.9.2
