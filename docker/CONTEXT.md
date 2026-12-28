# docker: the self-host runtime

One job: run the same Worker outside Cloudflare, under Miniflare (`server.mjs`), with
optional built-in mail receiving and sending. User instructions are in
[README.md](README.md).

| Path | What lives there |
|---|---|
| `server.mjs`, `assets-routing.mjs`, `client-ip.mjs`, `migrations.mjs` | The HTTP host |
| `builtin-ingress.mjs`, `smtp-ingress.mjs`, `mail-queue.mjs`, `mail-scanner.mjs` | Receiving mail |
| `smtp-transport.mjs`, `direct-mail.mjs` | Sending mail |
| `gateway-server.mjs`, `gateway.mjs` | Standalone reference gateway |

These files stay in one folder. The Dockerfile copies each by name, and self-hosters'
own Compose files start `gateway-server.mjs` by path.

## Inputs

- Reference (every run): `map/security.md`
- Reference (every run): `map/learnings/docker.md`
- Reference (every run): `map/effects.md`

## Rules

- Worker features used must exist in Miniflare too. The `scheduled()` handler is called
  by a `setInterval` shim; `email` and `queue` are not supported.
- Custom SMTP uses a private Miniflare service binding for outbound and a receive-only
  authenticated listener for a trusted queueing/scanning MTA. The listener is never
  published by default and never treats SMTP AUTH as an SPF/DMARC verdict.
- A new `.mjs` file needs its own `COPY` line in the `Dockerfile`.

## Check

`npm ci && npm test` passes (needs OpenSSL for throwaway TLS certificates).
