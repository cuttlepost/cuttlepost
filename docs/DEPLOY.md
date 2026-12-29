# Cloudflare deployment guide

How to upgrade, automate and maintain an instance on Cloudflare. For a first
installation, follow [Getting started](GETTING_STARTED.md). For Docker, see
[Docker self-hosting](../docker/README.md).

## Which config file to use

| File | For | Commands run from |
|---|---|---|
| `wrangler.jsonc` | Your own instance | The repository root |
| `worker/wrangler.jsonc` | The project's hosted instance, `app.cuttlepost.com` | `worker/` |

The root file has no account IDs. Wrangler finds the database by its name, and
`npm run setup` creates it. To rename your instance, change `name` before setup.

`worker/wrangler.jsonc` contains database IDs that exist only in the project's own
Cloudflare account, so it won't deploy to yours. If you already run your own
instance from an edited copy of it, keep doing that.
Switching files would create a second, empty instance.

## Upgrade

Back up first, then deploy the new version:

```bash
npx wrangler d1 export my-cuttlepost --remote --output backup.sql
git pull
npm run build
npm run deploy
```

If you deployed before the rename, your Worker and database are called
`my-hidemyemail`. After `git pull`, set `name` and `database_name` in `wrangler.jsonc`
back to that. Otherwise the deploy creates a second, empty instance and leaves the old
one running.

`npm run deploy` applies database migrations and then publishes the Worker. If a
migration fails, nothing is published. If publishing fails, the old version keeps
running and you can run the command again.

The backup contains your users' data. Destination addresses in it are encrypted,
but store it somewhere private. Keep a copy of `DESTINATION_ENCRYPTION_KEY` too:
without it those addresses can't be read.

## Automatic deploys

Cloudflare Workers Builds can deploy whenever you push to your fork. Connect the
repository to your Worker and use these settings:

| Setting | Value |
|---|---|
| Root directory | The repository root |
| Build command | `npm run build` |
| Deploy command | `npm run deploy` |

Migrations run on every deploy, so only build from a branch you trust. Turn off
builds for other branches.

### The project's hosted instance

The hosted instance uses the config in `worker/` and its own build script:

| Setting | Value |
|---|---|
| Branch | `main` |
| Root directory | `worker` |
| Build command | `bash scripts/cf-build.sh` |
| Deploy command | `npx wrangler deploy` |

`cf-build.sh` builds the dashboard and applies production migrations on `main`. It
skips migrations on other branches, except `dev`, which it applies to the preview
database.

The Worker also answers at `app.hidemyemail.dev`, its address before the rename.
Cloudflare forwards pages from there to `app.cuttlepost.com`, but not `/api/`, which
Amazon SNS, older phone apps and saved extension settings still call. Keep both custom
domains attached.

To preview a short-lived branch, use a separate Workers Builds project with its own
secrets and database:

| Setting | Value |
|---|---|
| Root directory | The repository root |
| Build command | `cd dashboard && npm ci && npm run build && cd ../worker && npm ci` |
| Deploy command | `cd worker && npm run deploy:preview` |

The deploy command migrates the preview database first.

## Set secrets by hand

`npm run setup` does this for a new instance. To set one value, run this from the
repository root:

```bash
npx wrangler secret put NAME
```

To generate the values yourself:

```bash
node worker/scripts/hash-password.mjs 'your-admin-passphrase'  # AUTH_PASSWORD_SALT and _HASH
openssl rand -hex 32      # SESSION_SECRET
openssl rand -hex 32      # ACTION_SECRET
openssl rand -base64 32   # DESTINATION_ENCRYPTION_KEY: base64, not hex
```

You also need `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY`, plus the plain
settings `SES_REGION`, `S3_INBOUND_BUCKET`, `SNS_INBOUND_TOPIC_ARN`,
`SNS_ALLOWED_TOPIC_ARN` and `APP_ORIGIN`. Setup stores the plain ones as secrets as
well, because secrets survive every deploy. A name can be a variable or a secret,
not both. See [Configuration](CONFIGURATION.md) for what each one does.

What happens if you change a secret later:

| Secret | Effect |
|---|---|
| `SESSION_SECRET` | Signs everyone out |
| `ACTION_SECRET` | Breaks unsubscribe links in mail already sent |
| `DESTINATION_ENCRYPTION_KEY` | Saved destination addresses can't be read. Don't change it |

## Test a deployment

1. In **Admin**, check that **Setup doctor** finds no problems.
2. Email an alias from another account and check that it arrives.
3. Reply. The sender should see the alias, and your real address shouldn't appear
   anywhere in the headers.
4. Run `npx wrangler tail` to watch for errors while you do this.

SNS can deliver a notification more than once. The Worker recognises repeats and
doesn't forward the message again. There is one exception: if the Worker stops
after SES accepts a message but before it records that, one duplicate can follow.
