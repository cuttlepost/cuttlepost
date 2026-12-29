# extension: the browser popup

One job: a Chromium Manifest V3 popup and inline autofill in vanilla TypeScript.
Credentials stay on the device. Access to all sites is granted at install, because the
button and self-hosted servers can be anywhere.

## Inputs

- Reference (every run): `map/learnings/extension.md`
- Reference (API changes): `docs/API.md`

## Rules

- It talks only to `/api/v1`, with an API key. It never uses a session.
- An alias is created only after an explicit click.
- Move or hide only our own controls when another extension's overlay is in the way.
- A new permission, or new data sent to the server, also changes
  [STORE_LISTING.md](STORE_LISTING.md) and [the privacy policy](../docs/PRIVACY.md).
- Keep GPL code out; this repo is MIT. Detection rules taken from DuckDuckGo are credited
  in `THIRD_PARTY_NOTICES.md`.

## Check

`npm ci && npm test && npm run build && npm run zip` passes. The ZIP is reproducible.
