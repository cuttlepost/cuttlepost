# If you change X, open Y

First-order effects only. Each row names the files that have to move together.

## API and database

| Changing | Also open | Does not hit |
|---|---|---|
| a runtime setting | [config.ts](../worker/src/config.ts) (`SETTING_DEFINITIONS`), [admin/settings.ts](../worker/src/api/routes/admin/settings.ts) for cross-field and D1 checks, [SystemSettingsSection.tsx](../dashboard/src/pages/admin/SystemSettingsSection.tsx), [CONFIGURATION.md](../docs/CONFIGURATION.md) | [routes/settings.ts](../worker/src/api/routes/settings.ts), which holds user settings |
| a table that references `users` | a new file in [migrations](../worker/migrations), `hardDeleteUser` in [purge.ts](../worker/src/lib/purge.ts) | |
| a request or response shape | [contracts/api.ts](../worker/src/contracts/api.ts), [contracts/requests.ts](../worker/src/contracts/requests.ts), [dashboard api.ts](../dashboard/src/api.ts), [APIClient.swift](../ios/Cuttlepost/Networking/APIClient.swift), [ApiClient.kt](../android/app/src/main/java/com/cuttlepost/app/net/ApiClient.kt) | the extension, which uses only `/api/v1` |
| `/api/v1` | [v1.ts](../worker/src/api/routes/v1.ts), [extension api.ts](../extension/src/api.ts), [API.md](../docs/API.md) | the dashboard and the mobile apps |
| alias limits, names or default destination | [db/aliases.ts](../worker/src/db/aliases.ts), [alias-format.ts](../worker/src/lib/alias-format.ts) | the two routes that call them, [aliases.ts](../worker/src/api/routes/aliases.ts) and `v1.ts` |
| an error users can see | [errors.ts](../dashboard/src/lib/errors.ts) | the API string, which the native apps and the extension show or match |
| a public endpoint | [app.ts](../worker/src/api/app.ts), twice: mount it before the session guard and add it to the exempt list | |

## Sign-in

| Changing | Also open |
|---|---|
| fresh auth | [auth-helpers.ts](../worker/src/api/auth-helpers.ts), [FreshAuth.tsx](../dashboard/src/security/FreshAuth.tsx), [FreshAuthentication.swift](../ios/Cuttlepost/Views/Settings/FreshAuthentication.swift), [FreshAuthCoordinator.kt](../android/app/src/main/java/com/cuttlepost/app/ui/FreshAuthCoordinator.kt) |
| password hashing | [auth.ts](../worker/src/lib/auth/auth.ts), [pbkdf2.mjs](../worker/scripts/pbkdf2.mjs), and every stored hash |

## Mail

| Changing | Also open |
|---|---|
| headers of forwarded mail | both paths in [inbound.ts](../worker/src/email/inbound.ts), and [forward-headers.ts](../worker/src/lib/mail/forward-headers.ts) |
| headers of replies | [reply.ts](../worker/src/email/reply.ts), [reply-headers.ts](../worker/src/lib/mail/reply-headers.ts) |
| how mail is sent | [mail.ts](../worker/src/lib/mail/mail.ts), [smtp-transport.mjs](../docker/smtp-transport.mjs), [direct-mail.mjs](../docker/direct-mail.mjs), [MAIL_PROVIDERS.md](../docs/MAIL_PROVIDERS.md) |
| an AWS call or a stack output | [cuttlepost.yaml](../infra/aws/cuttlepost.yaml), [doctor.ts](../worker/src/lib/doctor.ts), [setup.mjs](../worker/scripts/setup.mjs), [AWS_SES_SETUP.md](../docs/AWS_SES_SETUP.md) |

## Build, release and docs

| Changing | Also open |
|---|---|
| a Worker entry point (`fetch`, `scheduled`, `email`, `queue`) | [index.ts](../worker/src/index.ts), [server.mjs](../docker/server.mjs), which supports only `fetch` and `scheduled` |
| a workflow file | [client-ip.test.mjs](../docker/client-ip.test.mjs) and [validate-release.test.mjs](../worker/test/validate-release.test.mjs), which check workflow contents |
| the name of the TestFlight or Release workflow, or the build number format | [testflight-distribute.yml](../.github/workflows/testflight-distribute.yml), [testflight-distribute.mjs](../worker/scripts/testflight-distribute.mjs) |
| the version | everything [validate-release.mjs](../worker/scripts/validate-release.mjs) compares, listed in [shipping.md](shipping.md) |
| the `sharp` version | the overrides in both [worker](../worker/package.json) and [docker](../docker/package.json) |
| what is stored, how long, or which company receives it | [PRIVACY.md](../docs/PRIVACY.md) and [STORE_LISTING.md](../extension/STORE_LISTING.md) |
| the logo or mascot | [icons.mjs](../website/scripts/icons.mjs), which writes every icon, then [screenshots.mjs](../website/scripts/screenshots.mjs) |
| the product name | these keep the former name because installs depend on them: app IDs, `hidemyemail://`, the iOS keychain service, the Android key alias and notification channel, the recovery HMAC prefix, the Docker volume and D1 name, the Docker Hub image, the hosted Worker and its databases. The server still reads `X-HideMyEmail-` headers and `_hidemyemail` DNS records |
| how the dashboard looks | [screenshots.mjs](../website/scripts/screenshots.mjs), to refresh the pictures |

## Outside this repo

Nothing in the tree shows these, so check them by hand.

- Installed phone apps and extensions are older than the server. Keep API strings and
  response fields working for them.
- Self-hosters deploy from the root `wrangler.jsonc` and `package.json`, and apply
  migrations when they upgrade.
- AWS SNS posts to `/api/ses/notification` and `/api/ses/inbound` on every install.
- addy.io-compatible clients call `/api/v1`.
