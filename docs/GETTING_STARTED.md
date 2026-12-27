# Getting Started

This guide gets a new HideMyEmail instance running with your own domain.

## Choose a deployment mode

### Cloudflare Worker, recommended

Use this for the intended serverless setup:

- Cloudflare Worker + Worker Assets for API and dashboard.
- Cloudflare D1 for state.
- AWS SES/S3/SNS for inbound and outbound email.

Follow this page, then continue with [AWS SES setup](AWS_SES_SETUP.md).
An experimental [setup without AWS](CLOUDFLARE_EMAIL.md) uses Cloudflare for mail instead.

### Docker self-host

Use this to run the Worker locally in a container with Miniflare:

- Docker hosts the API and dashboard.
- Local SQLite stores D1 data.
- AWS SES/S3/SNS still handles mail.

See [Docker self-hosting](../docker/README.md).

## Prerequisites

- Cloudflare account with Workers and D1.
- AWS account with SES receiving in your chosen region.
- Domain DNS access.
- Node.js 24+.
- AWS SES production access if sending to unverified external recipients.

## 1. Fork or clone

```bash
git clone https://github.com/tilianb/hidemyemail.git
cd hidemyemail
```

## 2. Install and build

```bash
cd dashboard
npm ci
npm run build

cd ../worker
npm ci
```

## 3. Create D1 databases

```bash
npx wrangler d1 create hidemyemail
npx wrangler d1 create hidemyemail-preview
```

Paste the returned IDs into `worker/wrangler.jsonc`:

- production `database_id`
- production `preview_database_id`, if you use Wrangler preview databases
- `env.preview.d1_databases[0].database_id`, if you deploy the preview environment

Apply migrations:

```bash
npx wrangler d1 migrations apply DB --remote --env=""
```

For preview:

```bash
npx wrangler d1 migrations apply DB --remote --env preview
```

Back up an existing D1 database before upgrading. Apply all migrations before
deploying code that depends on them, and do not run mixed old/new Worker
versions during the migration. Security migrations `0030` through `0033` add
auth-artifact replay protection, delivery idempotency, mail-quota reservations,
and the in-flight SES send fence.

## 4. Generate secrets

From `worker/`, one interactive pass generates and pushes everything
(admin passphrase, random secrets, optional AWS credentials):

```bash
npm run setup   # new deployments only; never key rotation
```

See [Configuration](CONFIGURATION.md) for the manual per-secret equivalent
and what each value does.

Repeat with `--env preview` for preview secrets you actually use.

## 5. Configure plain environment variables

These are not secrets, but they are deployment-specific:

- `SES_REGION`
- `S3_INBOUND_BUCKET`
- `SNS_INBOUND_TOPIC_ARN`
- `SNS_ALLOWED_TOPIC_ARN`
- `APP_ORIGIN` if passkeys are enabled

Set them in the Cloudflare dashboard or via Wrangler deploy flags. The Wrangler config sets `keep_vars: true` to preserve Cloudflare-managed vars.

`APP_ORIGIN` must exactly match the browser-visible HTTPS origin. iOS native
passkeys also require `APPLE_APP_ID` and a matching AASA response; see
[Configuration](CONFIGURATION.md). Native Android passkey enrollment requires
`ANDROID_APP_ORIGINS` derived from the release signing certificate and a
matching `assetlinks.json` response. Self-hosted apps use the authenticated
browser handoff instead and do not need a mobile-app association.

## 6. Configure AWS and DNS

Continue with [AWS SES setup](AWS_SES_SETUP.md). You need SES domain verification, an S3 bucket, SNS topics, and DNS records before mail will flow.

## 7. Deploy

Manual deploy from your machine:

```bash
cd dashboard
npm run build

cd ../worker
npm run deploy
```

`npm run deploy` applies production D1 migrations before publishing the
Worker. If migration fails, the Worker is not published. If deploy fails after
a backward-compatible migration, the old Worker remains active; retrying
`npm run deploy` is safe.

Preview:

```bash
cd worker
npm run deploy:preview
```

### Automatic deploys (Cloudflare Workers Builds)

This repo deploys via **two separate Workers Builds projects** so prod and preview stay fully isolated:

| Worker | Branch | Root dir | Build command | Deploy command |
|--------|--------|----------|---------------|----------------|
| `hidemyemail` | `main` | `worker` | `bash scripts/cf-build.sh` | `npx wrangler deploy` |
| `hidemyemail-preview` | `dev` | repo root | `bash worker/scripts/cf-build.sh` | `cd worker && npx wrangler deploy --env preview` |

`worker/scripts/cf-build.sh` is cwd-agnostic. It builds the dashboard and runs `wrangler d1 migrations apply --remote` against the correct D1 (`hidemyemail` for main, `hidemyemail-env` for dev) before Cloudflare runs the deploy command. The schema stays in sync with the code being deployed. CF Builds provides wrangler auth implicitly. You do not need GitHub secrets.

## 8. First dashboard setup

1. Open your Worker URL.
2. Log in with the admin passphrase used to create `AUTH_PASSWORD_HASH`.
3. Go to Admin → Global domains.
4. Add your domain.
5. Publish the TXT verification record shown in the dashboard.
6. Verify the domain and set it as the main global domain.
7. Add and verify a destination inbox.
8. Send a test email to a new alias.

## Invite people

Public registration is off by default. To let specific people in, keep it off
and send invites:

1. Go to Admin → Invites.
2. Optionally add a private note, such as who the invite is for. Only you see it.
3. Choose how long the link lasts: 1, 7 (default) or 30 days.
4. Create the invite and copy the link straight away. Only a hash is stored, so
   it cannot be shown again. Lost links can be revoked and replaced.

Each link creates one ordinary account, then stops working. A sign-up that fails,
for example because the passphrase is too short, does not use it up. Revoking
only affects unused links; to remove someone who has already joined, use
Admin → Users.

Creating an invite asks for your passphrase or passkey again if you signed in
more than 10 minutes ago, and needs `APP_ORIGIN` to be set because the link
points there.

If you turn User Registration on, anyone can sign up and invites are optional. A
valid invite is still marked as used by whoever signs up with it, and an invalid
one is ignored.

Unused invites and their notes are deleted 30 days after they expire. A used
invite is deleted together with the account it created.

## Next docs

- [AWS SES setup](AWS_SES_SETUP.md)
- [Configuration](CONFIGURATION.md)
- [Troubleshooting](TROUBLESHOOTING.md)
- [Security](SECURITY.md)
