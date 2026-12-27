# Self-host hidemyemail in Docker

Runs the production Cloudflare Worker unchanged inside a container, using
[Miniflare](https://github.com/cloudflare/workers-sdk/tree/main/packages/miniflare)
as the runtime. D1 is a local SQLite file; the dashboard SPA is served by
Miniflare's built-in Assets binding. Same routing semantics as prod.

Multi-arch images (`linux/amd64` + `linux/arm64`) are published to GHCR on
`main`. Exact stable release tags publish version tags to GHCR and Docker Hub.

---

## TL;DR

```bash
git clone https://github.com/tilianb/hidemyemail.git
cd hidemyemail
```

Create the AWS resources as in
[Getting started, step 1](../docs/GETTING_STARTED.md#1-create-the-aws-resources),
then:

```bash
cp docker/.env.example docker/.env
node worker/scripts/setup.mjs --print --stack hidemyemail >> docker/.env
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
2. **AWS account** with SES enabled in a region near you. The container
   replaces the Workers runtime; mail flows through SES.
3. **A domain** you control, with DNS access.

If you prefer to drop AWS entirely and run your own SMTP, this image is not the right path. That requires a larger project with Haraka or Postfix, IP reputation, and DNS.

---

## AWS setup (one time)

Docker uses the same AWS setup as Cloudflare. The template in
[`infra/aws/hidemyemail.yaml`](../infra/aws/hidemyemail.yaml) creates all of it.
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

Docker Hub is the default registry. To use GHCR instead:

```bash
IMAGE=ghcr.io/tilianb/hidemyemail docker compose pull
IMAGE=ghcr.io/tilianb/hidemyemail docker compose up -d
```

### Pin a release

```bash
IMAGE_TAG=v1.2.3 docker compose up -d
```

### Build from source

For development or if you don't want to trust GHCR:

```bash
PULL_POLICY=never docker compose build
PULL_POLICY=never docker compose up -d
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
pass through) `X-HideMyEmail-Client-IP`. Do not trust an entire subnet. Leave
`TRUSTED_PROXY_IPS` unset when accessing the loopback publication directly.

**Caddy** (one-liner, auto-renews Let's Encrypt):

```caddyfile
hidemyemail.example.com {
    reverse_proxy localhost:8787 {
        header_up X-HideMyEmail-Client-IP {remote_host}
    }
}
```

For that same-host Caddy example, set `TRUSTED_PROXY_IPS=127.0.0.1,::1`. If
Caddy reaches the published port through a VM or container bridge, use the
single peer address seen by the app instead. Requests from a trusted peer that
omit the header, contain an invalid address, or append multiple addresses are
rejected.

**Cloudflare Tunnel** (no inbound port needed):

```bash
cloudflared tunnel --url http://localhost:8787
```

Configure the tunnel to overwrite `X-HideMyEmail-Client-IP` with the original
client address and trust only cloudflared's socket peer. Do not forward an
incoming value of this private header.

Then use that public address as the stack's `WorkerUrl`.

---

## Volumes & backups

| Volume | Mount | Contents |
|--------|-------|----------|
| `hidemyemail-data` | `/data` | SQLite D1 file (`/data/d1/…`) |

**Backup:**

```bash
docker run --rm -v hidemyemail-data:/data -v "$PWD":/out \
  alpine tar czf /out/hidemyemail-$(date +%F).tar.gz -C /data .
```

**Restore:**

```bash
docker compose down
docker run --rm -v hidemyemail-data:/data -v "$PWD":/in \
  alpine sh -c "rm -rf /data/* && tar xzf /in/hidemyemail-YYYY-MM-DD.tar.gz -C /data"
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
| 502 on `/api/ses/inbound` | SNS subscription not confirmed. Check `docker compose logs app` — worker auto-confirms but prints the URL if it fails. |
| SPA loads but API returns 404 | Asset router stole the request. Confirm `routerConfig.static_routing.user_worker` in `server.mjs` lists `/api/*`. |
| `port is already allocated` | Something else on `:8787`. Set `HOST_PORT=18787` in `.env`. |
| Image pull fails (`denied`) | GHCR package is private. Make it public in your fork's Packages settings, or `docker login ghcr.io` first. |

---

## What's not (yet) supported here

- **Multi-region** — single container, single SQLite file. Run one region or
  replicate at the storage layer (Litestream, etc.).
- **Cloudflare-style analytics** — Miniflare writes to stdout. Pipe to your
  log stack.

---

## Why Miniflare?

Same `workerd` runtime as production, with D1 and Assets bindings wired. Raw `workerd` forces a hand-rolled D1 shim. A Node port requires rewriting every request handler against a different runtime. Code changes in `worker/`: **zero**.
