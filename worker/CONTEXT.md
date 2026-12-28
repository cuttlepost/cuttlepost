# worker: the backend

One job: the Cloudflare Worker that serves the API, handles mail and runs the
cleanup schedule.

| Path | What lives there |
|---|---|
| `src/api/` | Hono app. `app.ts` wires routes and the session guard; handlers are in `routes/` |
| `src/email/` | Mail pipeline: `router.ts` dispatches to `inbound.ts` (forward), `reply.ts` (reverse-alias replies) and `action.ts` (signed mailto actions) |
| `src/db/` | D1 query helpers, re-exported through `db/queries.ts` (`import * as q`) |
| `src/lib/mail/` | Building, encrypting and sending mail. `mail.ts` picks SES, Cloudflare, SMTP or direct |
| `src/lib/auth/` | Sessions, passkeys, TOTP, recovery, API keys and invites |
| `src/lib/push/` | APNs and FCM |
| `src/lib/aws/` | SES, S3 and SNS clients |
| `src/lib/` | Shared helpers: settings, crypto, cleanup, setup doctor |
| `src/contracts/` | Types and Zod schemas shared with the dashboard |
| `migrations/` | D1 migrations, numbered `00NN_name.sql`, append-only |
| `test/` | Vitest in the real Workers runtime (`cloudflare:test` env) |

## Inputs

- Reference (every run): `map/security.md`
- Reference (every run): `map/effects.md`
- Reference (every run): `map/learnings/worker.md`
- Reference (mail changes): `map/learnings/mail.md`
- Reference (sign-in, account or recovery changes): `map/learnings/auth.md`

Load the mail and auth files only for that kind of change.

## Rules: API

- `app.ts` route order matters: public routers are mounted BEFORE the session guard, and
  the guard also has an exempt-path list. New public endpoints need both. `/api/v1` does
  the same with its own Bearer-key middleware and CORS policy (see the top of
  `createApp`).
- Alias-creation rules (quota, local-part validation and generation, default destination)
  are shared by `routes/aliases.ts` and the addy.io API in `routes/v1.ts`. Change them in
  `db/aliases.ts` and `lib/alias-format.ts` so the two cannot drift.
- Pure dashboard/Worker DTOs live in `src/contracts/api.ts`; Zod request schemas live in
  `requests.ts`. Browser imports must be type-only, without Worker bindings. Native bearer
  and extension API-key transports remain separate.
- Keep API error strings short and stable, because the native apps and the extension show
  or match them. Plain wording for users goes in `dashboard/src/lib/errors.ts`.
- Settings: add the default, validation, env mapping, and secret/fresh-auth metadata to
  `SETTING_DEFINITIONS` in `src/config.ts`. Defaults and security classifications derive
  from it. Preserve explicit empty overrides versus null resets.

## Rules: data

- Migrations: new numbered file; never edit an applied one. Keep columns nullable or
  defaulted so existing rows keep their behavior. Code does NOT tolerate missing tables:
  try/catch migration fallbacks were removed on purpose.
- The Worker can be 300 ms from D1, so batch queries or run them together.
  `test/api-stats.test.ts` limits the trips of common requests. `placement` in
  `wrangler.jsonc` must stay near the hosted database.
- `wrangler.jsonc` sets `keep_vars: true`; deploys must not clobber dashboard-managed
  vars (`npm run deploy` already passes `--keep-vars`).

## Rules: mail

- `inbound.ts` has two forwarding paths: raw-MIME header rewrite (default) and full
  mimetext rebuild (inline actions, over quota). Header changes must be applied to BOTH.
- One SES notification lists every recipient of a message. Handle each entry of
  `receipt.recipients` under its own delivery claim.
- Record permanent parse failures as events. A thrown error means "retry", and SNS
  repeats it for days.

## Setup and runtimes

- The Worker has four entry points: `fetch`, `scheduled`, `email` and `queue`. Docker
  supports only the first two.
- `npm run setup` creates the first-deploy secrets (interactive; `-- --print` emits
  KEY=VALUE lines for the Docker `.env`). It shares its PBKDF2 derivation with
  `scripts/hash-password.mjs` through `scripts/pbkdf2.mjs`.
- Local dev: `npx wrangler dev` here plus `npm run dev` in `dashboard/`, which proxies
  to it.

## Check

`npm ci && npm test && npx tsc --noEmit` passes. Every behavior change has a test in
`test/`: build the app with `createApp()` and call `app.request(...)` with a signed
cookie, or call `handleInbound`/`handleReply` directly with a `__sesSend` sentinel env to
capture outbound mail. Tests use real SQLite with the migrations applied automatically.
