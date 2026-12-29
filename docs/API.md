# API (addy.io-compatible)

HideMyEmail exposes an [addy.io](https://addy.io/api-documentation/)-compatible
API under `/api/v1` so tools that already speak the addy.io dialect work
unmodified, most usefully **Bitwarden's username generator**.

The separate dashboard/native `/api` surface uses session authentication.
Its alias create/update, destination create, and admin settings endpoints
validate JSON shapes at runtime and reject incorrectly typed payloads with
HTTP 400. Alias updates still distinguish omitted fields (unchanged) from
`null` labels/destinations (clear or resolve the default as applicable).
This does not change `/api/v1` authentication or its response format.

## Authentication

Create an API key in **Settings → API Keys** (shown once, store it in your
password manager) and send it as a bearer token:

```
Authorization: Bearer hme_…
```

Keys can be revoked from the same Settings card at any time. They are stored
hashed server-side and stop working immediately when revoked, when the
account is disabled, or when the account is deleted.

## Bitwarden setup

In Bitwarden's generator, choose **Username → Forwarded email alias**:

| Field | Value |
| --- | --- |
| Service | `addy.io` |
| API access token | your `hme_…` key |
| Domain | one of your instance's domains (e.g. `hidemyemail.dev`) |
| Self-host server URL | your instance origin (e.g. `https://app.hidemyemail.dev`) |

Generated aliases forward to your **default verified destination**. Set one
in the dashboard first.

## Endpoints

All endpoints require the bearer key. Errors use addy.io's
`{"message": "…"}` shape.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/api-token-details` | Validate the token; returns its name |
| GET | `/api/v1/domain-options` | Domains you can create aliases on |
| GET | `/api/v1/destination-options` | Verified destinations available to the authenticated user |
| GET | `/api/v1/aliases` | List aliases (`filter[search]=` supported) |
| POST | `/api/v1/aliases` | Create an alias |
| GET | `/api/v1/aliases/:id` | Fetch one alias |
| DELETE | `/api/v1/aliases/:id` | Delete an alias (204) |
| POST | `/api/v1/active-aliases` | Activate an alias (`{"id": …}`) |
| DELETE | `/api/v1/active-aliases/:id` | Deactivate an alias (204) |

`GET /api/v1/domain-options` includes `customAliasDomains`, the subset of
returned domains on which the authenticated user may create a chosen local
part. Clients should only offer the `custom` format for those domains.

### POST /api/v1/aliases

```json
{
  "domain": "hidemyemail.dev",        // optional: defaults to the main global domain
  "description": "Website: example.com", // optional: stored as the alias label
  "format": "random_characters",      // optional: random_characters (default) | uuid | custom
  "local_part": "shop",               // required when format is "custom"
  "destination_id": "7"               // optional: verified destination from destination-options
}
```

Response `201`:

```json
{
  "data": {
    "id": "42",
    "email": "x7k2p9qa@hidemyemail.dev",
    "local_part": "x7k2p9qa",
    "domain": "hidemyemail.dev",
    "active": true,
    "description": "Website: example.com",
    "emails_forwarded": 0,
    "created_at": "2026-07-04 12:00:00"
  }
}
```

(Other addy.io alias fields are present with neutral values for client
compatibility; `format: "random_words"` is not supported and returns `422`.)

Notes:

- Alias creation respects the instance's `max_total_aliases` quota (`403`
  when exceeded).
- `custom` local parts on a global domain require the admin to enable
  *custom aliases* for that domain; on your own subdomains they always work.
  Names such as `postmaster`, `admin`, and `security` are reserved for the
  operator on global domains (`422`).
- `destination_id`, when provided, must identify one of the authenticated
  user's verified destinations. Without it, global aliases use the user's
  default verified destination as before.
- Aliases created here record `source = "api"`.

## Dashboard session API (not addy.io)

Session-authenticated `/api` routes accept an optional `X-Expected-User-ID`
header containing the decimal ID from `/api/account/profile`. A mismatch with
the verified session returns `409` before the route runs. The dashboard uses
this to prevent a stale tab from acting on an account signed in by another tab,
including when that account has valid fresh authentication. The header is only
an account-consistency check: it never replaces session authentication and does
not affect `/api/v1` API-key authentication. Clients without it remain supported.

`POST /api/admin/users/:id/recovery` requires an admin session and fresh
authentication. With `sendEmail: true`, acceptance by the configured outbound
provider returns
`{ "ok": true, "delivery": "email" }`. Missing delivery configuration returns
an error without replacing existing recovery state. A send failure after
issuance returns HTTP 200 with `{ "ok": false, "delivery": "manual", "token":
"…", "message": "…" }`; the admin must share that link manually, not claim the
email was sent. Without email delivery, the response remains `{ "token": "…" }`.
Responses containing tokens use `Cache-Control: no-store`.

### Contact form

`POST /api/contact` is public and answers `404` until the `contact_url` setting is set.
Browsers can call it only from the site in that setting. It takes
`{ "email": "…", "message": "…" }`, with a message of 10 to 5,000 characters, and emails it
to the admin account's default destination. That address is never returned. The limits are
5 messages per IP address and 50 in total in 24 hours.

### PGP keys

| Method | Path | Access |
| --- | --- | --- |
| PUT | `/api/destinations/:id/pgp` | Session and fresh authentication. `{ "public_key": "…" }` with one ASCII-armoured public key. Returns `pgp_fingerprint` |
| DELETE | `/api/destinations/:id/pgp` | Session and fresh authentication. Turns encryption off |

`GET /api/destinations` returns `pgp_fingerprint` for each inbox, or `null`.

### Invites

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/admin/invites` | Admin session. Lists invites with a `status` of `active`, `used`, `revoked` or `expired`; never the code |
| POST | `/api/admin/invites` | Admin session and fresh authentication. Optional `expires_in_days` (1, 7 or 30; default 7) and `note` (up to 100 characters). Returns `201` with `code` and `url`, once |
| DELETE | `/api/admin/invites/:id` | Admin session. Revokes an unused invite; `409` if it was already used |
| POST | `/api/invite/check` | Public, rate limited per IP. `{ "code": "…" }` returns `{ "valid": true }` or `{ "valid": false }` |

`POST /api/register` accepts an optional `invite`. While registration is
disabled a valid invite is required; an unusable one returns `403` with
`"code": "invite_invalid"`, whatever the reason. While registration is open a
valid invite is marked used and an invalid one is ignored.
