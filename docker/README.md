# Self-host Cuttlepost in Docker

Runs the production Cloudflare Worker unchanged inside a container, using
[Miniflare](https://github.com/cloudflare/workers-sdk/tree/main/packages/miniflare)
as the runtime. D1 is a local SQLite file; the dashboard SPA is served by
Miniflare's built-in Assets binding. Same routing semantics as prod.

Multi-arch images (`linux/amd64` + `linux/arm64`) are published to GHCR on
`main`. Exact stable release tags publish version tags to GHCR and Docker Hub.

---

## TL;DR

```bash
git clone https://github.com/cuttlepost/cuttlepost.git
cd cuttlepost
cp docker/.env.example docker/.env
```

Fill in the secrets and the mail settings. Do one of these:

- **AWS SES (default).** Create the AWS resources as in
  [Getting started, step 1](../docs/GETTING_STARTED.md#1-create-the-aws-resources),
  then run `node worker/scripts/setup.mjs --print --stack cuttlepost >> docker/.env`.
- **No AWS.** Run `docker/gen-secrets.sh >> docker/.env`, then choose how to
  receive and send in [Mail providers](../docs/MAIL_PROVIDERS.md).

Set `APP_ORIGIN` in `docker/.env`, then start it:

```bash
cd docker
docker compose up -d
open http://localhost:8787
```

The setup script asks for an admin passphrase and your dashboard address, reads the
AWS settings from the stack, and can create the AWS access key. It needs Node.js 24
and the AWS CLI. The added lines replace the example values above them in `.env`.
Leave out `--stack` to type the AWS values in, or run `./gen-secrets.sh >> .env` to
generate only the app secrets.

`.env` now contains your secrets, so keep it private.

---

## Prerequisites

You need:

1. **Docker** with the `compose` plugin (Docker Desktop, Colima, OrbStack, or
   server-side Docker Engine).
2. **A mail transport:** use AWS SES, or let Docker receive mail itself. For
   forwarding, choose SES, an SMTP provider on 587/465, or direct delivery on
   port 25.
3. **A domain** you control, with DNS access.

Custom SMTP settings are available in `.env` and the fresh-auth-protected Admin
Settings panel. Explicit database overrides win over environment values;
resetting an override restores `.env`. Inbound and outbound credentials are
independent. See the [mail provider guide](../docs/MAIL_PROVIDERS.md) for
provider SMTP, direct delivery, and external-gateway setup.

## Simple Docker mail receiving

Docker can receive Internet mail without AWS SES or a separately configured
mail gateway:

1. Set `MAIL_INBOUND_PROVIDER=builtin` and
   `MAIL_HOSTNAME=mail.example.com` in `.env`.
2. Create an A/AAAA record for that hostname pointing to the Docker server.
3. Point each alias domain's MX record to `mail.example.com`.
4. Allow **inbound TCP port 25** in the host and provider firewalls.
5. Start the mail-enabled stack:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.mail.yml up -d
   ```

Cuttlepost rejects unknown recipients and stores accepted mail in an encrypted
retry queue. It checks SPF/DKIM/DMARC, scans spam with Rspamd and viruses with
ClamAV, then runs the normal alias forwarding rules. ClamAV needs about 3–4 GB
of available RAM and may take several minutes to download signatures on its
first start. Admin mail status shows scanner and queue state.

Receiving and sending are separate. Many hosting suppliers allow **inbound**
port 25 but block **outbound** port 25. In that case, keep built-in receiving
and select custom SMTP with your provider's port 587/STARTTLS or 465/TLS.

Direct outbound delivery is optional. Select it only when outbound port 25 is
available and you can configure matching PTR/reverse DNS, SPF, and the DKIM TXT
records shown in Admin. Remote systems may reject a new or poorly reputed
server IP, so provider SMTP is the easier default.

For an existing Stalwart, Maddy, or other public MTA, use the private external
gateway listener instead of this public mail overlay. The gateway must add
trusted SPF, DMARC, spam, and virus results before authenticated TLS relay. See
[External SMTP gateway](../docs/MAIL_PROVIDERS.md#external-smtp-gateway) for the
network layout, exact header contract, certificate mounts, and cutover checks.

### Standalone reference gateway

The supplied [`docker-compose.gateway.yml`](docker-compose.gateway.yml) overlay
uses `docker.io/tilianb/hidemyemail:${IMAGE_TAG:-latest}` for both app and
gateway, plus pinned Rspamd and ClamAV images. It publishes only the gateway's
SMTP port 25, keeps the app handoff private, and uses authenticated,
certificate-verified STARTTLS between them. The gateway owns a separate
encrypted queue and rejects mail for domains outside `GATEWAY_DOMAINS`.

**The published image includes the gateway from v1.5.0.**
Follow the [reference gateway setup](../docs/MAIL_PROVIDERS.md#reference-gateway-compose-stack)
for environment values, dedicated credentials, certificate creation and
permissions, DNS, and queue monitoring. Do not combine
the gateway and built-in mail overlays. This reference has no public STARTTLS,
DSN/bounce generation, or public per-alias RCPT lookup; the guide explains those
limits and operator-managed MTA integration.

---

## AWS setup (one time)

Docker uses the same AWS setup as Cloudflare. The template in
[`infra/aws/cuttlepost.yaml`](../infra/aws/cuttlepost.yaml) creates all of it.
Once the container is running behind HTTPS:

1. Deploy the stack again with `WorkerUrl` set to your public address, and activate
   the receipt rule set. See
   [step 4](../docs/GETTING_STARTED.md#4-connect-aws-to-your-worker).
2. Add the DNS records and request production access, as in
   [steps 5 and 6](../docs/GETTING_STARTED.md#5-add-the-dns-records).
3. Open **Admin**. **Setup doctor** lists anything that is still missing.

To create the resources by hand, see
[Set it up by hand](../docs/AWS_SES_SETUP.md#set-it-up-by-hand).

The container verifies each AWS SNS signature and topic before it confirms a
subscription or processes a message, so there is no shared secret to set.

---

## Running

### Pull pre-built image (recommended)

```bash
docker compose pull
docker compose up -d
```

Docker Hub is the default registry. To use GHCR, set
`IMAGE=ghcr.io/cuttlepost/cuttlepost` in `.env`, then run:

```bash
docker compose pull
docker compose up -d
```

### Pin a release

Set `IMAGE_TAG=v1.2.3` in `.env` (replace with a validated release), then run
`docker compose pull && docker compose up -d`. Persist the registry and tag in
`.env` so later restarts/upgrades do not switch back to Docker Hub `latest`.

### Build from source

For development, set `PULL_POLICY=never` in `.env` and run:

```bash
docker compose build
docker compose up -d
```

### Tail logs

```bash
docker compose logs -f app
```

### Stop / restart

```bash
docker compose down                 # stop, keep data
docker compose down -v              # stop + DELETE SQLite volume
docker compose restart app
```

---

## TLS / reverse proxy

The container speaks plain HTTP on `:8787`, published to `127.0.0.1` by
default. Do not change that binding to a public address. Put a reverse proxy
on the same host in front for TLS.

The supplied stack runs as non-root with all Linux capabilities dropped,
`no-new-privileges`, a read-only root filesystem, a bounded `/tmp` tmpfs, and
only `/data` writable. Preserve these controls. Do not add privileged mode,
host networking, the Docker socket, or broad host mounts.

Set `APP_ORIGIN` in `.env` to the canonical public dashboard origin seen by
users, including any non-default port, for example `https://mail.example.com`.
It is the single browser and WebAuthn RP origin and is required for passkey
origin/RP validation and must be HTTPS in production, with no path, query,
fragment, credentials, or trailing slash. Use `http://localhost:8787` only for
local development without TLS; `127.0.0.1` and `::1` are also accepted loopback
hosts. If omitted, the container still serves mail and ordinary authentication,
but passkey routes return a configuration error.

The container ignores all caller-supplied forwarding headers. For correct
rate-limit client addresses behind a proxy, set `TRUSTED_PROXY_IPS` to the
proxy's **exact socket peer IP** and make the proxy overwrite (never append or
pass through) `X-Cuttlepost-Client-IP`. Do not trust an entire subnet. Leave
`TRUSTED_PROXY_IPS` unset when accessing the loopback publication directly.

**Caddy** (one-liner, auto-renews Let's Encrypt):

```caddyfile
cuttlepost.example.com {
    reverse_proxy localhost:8787 {
        header_up X-Cuttlepost-Client-IP {remote_host}
    }
}
```

For that same-host Caddy example, set `TRUSTED_PROXY_IPS=127.0.0.1,::1`. If
Caddy reaches the published port through a VM or container bridge, use the
single peer address seen by the app instead. Requests from a trusted peer that
omit the header, contain an invalid address, or append multiple addresses are
rejected. The former name, `X-HideMyEmail-Client-IP`, still works, but a request
with both names and different addresses is rejected.

**Cloudflare Tunnel** (dashboard/API only, no inbound HTTP port needed):

```bash
cloudflared tunnel --url http://localhost:8787
```

Configure the tunnel to overwrite `X-Cuttlepost-Client-IP` with the original
client address and trust only cloudflared's socket peer. Do not forward an
incoming value of this private header.

For SES reception, use that public address as the stack's `WorkerUrl`. A
dashboard tunnel does not publish SMTP: built-in mail reception still needs public
inbound TCP port 25.

---

## Volumes & backups

| Volume | Mount | Contents |
|--------|-------|----------|
| `hidemyemail-data` | `/data` | SQLite D1 files, encrypted mail queue (`mail-queue/`), and direct-delivery keys/policies (`mail-keys/`) |
| `gateway-data` (gateway overlay) | Gateway `/data` | Separate encrypted inbound retry queue; preserve `GATEWAY_QUEUE_KEY` |

Preserve `DESTINATION_ENCRYPTION_KEY` with the backup. The key decrypts saved
destinations, SMTP credentials, queued MIME, and direct-delivery keys. Do not
generate a new key when restoring an existing volume.

Compose prefixes volume names with the project name. Discover actual names
with `docker volume ls` before backing up. Stop mail writers during a consistent
backup and include both data volumes and their respective keys when using the
reference gateway. Never run `down -v` as part of an upgrade or backup.

**Backup:**

Use the actual volume name, not the unprefixed Compose key. Include the same
Compose overlays for stop/start as for initial startup:

```bash
APP_VOLUME=docker_hidemyemail-data   # replace with your actual volume name
docker volume inspect "$APP_VOLUME" >/dev/null || exit 1
docker compose stop
docker run --rm -v "$APP_VOLUME":/data:ro -v "$PWD":/out \
  alpine tar czf /out/cuttlepost-$(date +%F).tar.gz -C /data .
docker compose up -d
```

**Restore:**

This replaces the selected volume's contents. Confirm the volume name and
archive, preserve the encryption key, and keep a backup of current data first.

```bash
APP_VOLUME=docker_hidemyemail-data   # replace with your actual volume name
docker volume inspect "$APP_VOLUME" >/dev/null || exit 1
docker compose down
docker run --rm -v "$APP_VOLUME":/data -v "$PWD":/in:ro \
  alpine sh -c "rm -rf /data/* && tar xzf /in/cuttlepost-YYYY-MM-DD.tar.gz -C /data"
docker compose up -d
```

---

## Migrations

`server.mjs` applies every `worker/migrations/*.sql` on boot, tracked in a
`d1_migrations` table inside the SQLite file before accepting HTTP traffic.
Each migration and its tracking row are atomic, so a failed migration rolls
back and is retried on the next start.

Security migrations `0030` through `0033` add auth-artifact replay protection,
durable SNS/SES delivery claims, atomic mail-quota reservations, and the
in-flight SES send fence.

Before upgrading, back up `/data` and stop every other app instance. Start one
new container against the database so it can finish migrations before serving
traffic. Do not roll back to an image that predates an applied migration.

---

## Updating

**Pre-built image** (most users):

```bash
docker compose pull
docker compose up -d
```

Back up the named volume first. The new container applies each pending
migration and its tracking row in one transaction before opening its listener.

**Built from source:**

```bash
git pull
PULL_POLICY=never docker compose build --pull
PULL_POLICY=never docker compose up -d
```

The image pins Miniflare to a version matching the worker's `wrangler` dev
dependency. If you bump `worker/package.json`, also update
`docker/package.json` and the `compatibilityDate` in `server.mjs` so workerd,
the bundle, and the runtime stay in sync.

---

## Troubleshooting

| Symptom | Likely cause / fix |
|---------|--------------------|
| `Missing required env vars` on start | `.env` not loaded or key blank. Run `docker compose config` to inspect resolved env. |
| Browser shows "unauthorized" on login | Wrong `AUTH_PASSWORD_HASH` / `_SALT`. Re-run `hash-password.mjs` and copy both lines. |
| `Failed to fetch S3 object` | IAM key lacks `s3:GetObject` on `S3_INBOUND_BUCKET`. |
| `SignatureDoesNotMatch` from SES | Container clock drift, or wrong `SES_REGION`. Restart Docker engine. |
| 502 on `/api/ses/inbound` | SNS subscription not confirmed. Check `docker compose logs app`. The Worker auto-confirms but prints the URL if it fails. |
| SMTP listener does not start | Restart after saving mail settings, then check required gateway credentials, TLS PEM mounts, or `MAIL_HOSTNAME`. See [mail troubleshooting](../docs/TROUBLESHOOTING.md#docker-smtp-or-mail-queue-fails). |
| Built-in mail stays queued | Check Rspamd and ClamAV health and free space in `/data`; ClamAV can take several minutes to download its first signatures. |
| SPA loads but API returns 404 | Asset router stole the request. Confirm `routerConfig.static_routing.user_worker` in `server.mjs` lists `/api/*`. |
| `port is already allocated` | Something else on `:8787`. Set `HOST_PORT=18787` in `.env`. |
| Image pull fails (`denied`) | GHCR package is private. Make it public in your fork's Packages settings, or `docker login ghcr.io` first. |

---

## What's not (yet) supported here

- **Multi-region:** single container, single SQLite file. Run one region or
  replicate at the storage layer (Litestream, etc.).
- **Cloudflare-style analytics:** Miniflare writes to stdout. Pipe to your
  log stack.

---

## Why Miniflare?

Same `workerd` runtime as production, with D1 and Assets bindings wired. Raw `workerd` forces a hand-rolled D1 shim. A Node port requires rewriting every request handler against a different runtime. Code changes in `worker/`: **zero**.
