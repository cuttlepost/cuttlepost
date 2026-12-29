# Learnings: sign-in, fresh auth and recovery, on every client

## What Has Worked

**2026-12-29: Passkey prompt on iPhone**
- Observation: On an iPhone, Safari did not show the autofill offer when the page opened, although the Chromium test with a simulated passkey passed. A full passkey request can open by itself, but may show a QR code to people without a passkey.
- Action: Open the full prompt only where a passkey on this device has worked before, once per page load. Try sign-in changes on a real iPhone.
- Confidence: medium

**2026-12-29: Slow sign-out and passkey autofill**
- Observation: `Clear-Site-Data: "cache"` holds the response while the browser searches its whole disk cache: about 300 ms with 3,000 files, against 1 ms for cookies and storage. Every passkey challenge overwrites the same cookie, so two requests at once can break a sign-in.
- Action: Keep API responses `no-store` instead of clearing the cache. Request sign-in challenges only through `dashboard/src/security/passkeySignIn.ts`, which runs them one at a time.
- Confidence: high

**2026-12-29: Moving the hosted app to another address**
- Observation: `APP_ORIGIN` decides the passkey RP ID, the allowed `Origin` and the links in mail, and both phone apps pin the official address. SNS posts mail to the old address and does not follow a redirect safely.
- Action: Change `APP_ORIGIN`, the phone pins, the entitlement and the extension default together, and map the old saved server to the new one. Redirect only pages, never `/api/`, and only after the deploy.
- Confidence: medium

**2026-09-06: Stale dashboard account binding**
- Observation: Fresh-auth continuations checked the account only after a freshness error, allowing a stale tab's first action to run against a different account with fresh shared cookies. A profile preflight alone would still leave a race before the mutation.
- Action: Bind dashboard requests to the loaded account with `X-Expected-User-ID` and compare it to the actual request's verified session before executing the route; reset the tab binding on explicit sign-in/out.
- Confidence: high

**2026-08-03: Fresh-auth action continuations**
- Observation: Fetching account context before every sensitive action adds a failure point and network round trip even when the existing fresh credential is valid.
- Action: Attempt the sensitive action first; only after `fresh_auth_required`, reserve one pending continuation, capture the current account while preparing elevation, and verify that account again before a single retry.
- Confidence: high

**2026-08-03: Recovery issuance ordering**
- Observation: Replacing administrative recovery state before validating the encrypted destination and canonical application origin can invalidate a usable recovery token even though email issuance cannot proceed.
- Action: Resolve and validate all recovery-email prerequisites before the compare-and-swap that installs new recovery state, then reuse those resolved values for delivery.
- Confidence: high

**2026-08-03: Authentication-generation fencing**
- Observation: The Worker session guard captures `auth_version` before route execution, so recovery or deletion can rotate credentials while an already-authorized request is still preparing a durable API key, passkey, MFA enrollment, or recovery-code write.
- Action: Bind every final credential-minting SQL statement to the live user's active, non-deleted `auth_version` in that same statement, and never return plaintext credentials when the generation predicate loses.
- Confidence: high

**2026-08-03: TOTP replay prevention**
- Observation: Verifying a TOTP value cryptographically does not make its 30-second counter one-use; concurrent login and reauthentication paths can otherwise accept the same value independently.
- Action: Persist the last accepted TOTP counter and advance it with a compare-and-swap in the same atomic finalization as the associated authentication artifact or security mutation.
- Confidence: high

**2026-08-01: Cross-platform security changes**
- Observation: Worker, dashboard, Android, and iOS fresh-auth contracts can drift unless each client is validated against the same response fields and endpoint sequence.
- Action: For authentication changes, test the Worker contract, dashboard, Android, and iOS, using platform CI whenever the available environment cannot run a required native toolchain.
- Confidence: high

**2026-08-01: Recovery-code entropy upgrade**
- Observation: Self-service recovery codes are 160-bit values, and migration `0029_recovery_auth_version.sql` clears pre-existing 40-bit code sets rather than preserving weak credentials.
- Action: Preserve 160-bit generation and invalidate stored credential sets when strengthening their entropy; do not silently grandfather weaker recovery codes.
- Confidence: high

## Patterns and Preferences

**2026-08-01: Web fresh-auth continuations**
- Observation: Dashboard requests use ambient HttpOnly cookies, so a captured continuation is not account-bound merely because it retains the same API module reference.
- Action: Capture the profile ID before the first sensitive request and compare that bound ID again before queuing and replaying a fresh-auth continuation.
- Confidence: high

**2026-08-01: Passkey assertion finalization**
- Observation: `lib/auth/auth-security.ts` can import the passkey counter CAS helper from `lib/auth/auth.ts` without a module cycle, allowing login and artifact finalization to share exactly one SQL update.
- Action: Keep passkey sign-count compare-and-swap SQL in `updatePasskeySignCount`; compose artifact consumption around that helper rather than duplicating the statement.
- Confidence: high

**2026-08-01: Passkeys for authenticated security actions**
- Observation: Discoverable passkey login can select a different principal, whereas MFA and fresh-auth challenges are dedicated artifacts bound to the current user, auth version, action or client channel.
- Action: Never reuse the standalone passwordless-login ceremony for an in-session security action; use the authenticated account-bound ceremony and preserve its anti-transfer and stale-auth-version tests.
- Confidence: high

**2026-08-01: Native 401 semantics**
- Observation: Native clients send bearer and fresh-auth headers without relying on cookies, but not every authenticated `401` means the bearer token expired: fresh-auth and credential-validation endpoints return semantic `401` responses that must preserve credentials.
- Action: Sign out only for an actual unauthorized authenticated request; surface login, MFA, reauthentication, and fresh-auth failures without clearing bearer or fresh-auth state.
- Confidence: high

**2026-08-01: Shared passphrase salt**
- Observation: `AUTH_PASSWORD_SALT` derives both the configured admin hash and every stored non-admin `passphrase_hash`.
- Action: Treat salt rotation as a full credential migration that rehashes every account and the admin credential; changing only the configured admin hash would strand users.
- Confidence: high
