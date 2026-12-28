# HideMyEmail: start here

Guidance for AI coding agents and new contributors. This file only points at
things. The rules live in the files it links to.

HideMyEmail is a self-hosted, serverless email alias service: a Cloudflare Worker
(Hono) with D1 (SQLite), a React dashboard, and AWS SES/S3/SNS for receiving and
sending mail. One Worker serves both the API and the built dashboard.

## Where things live

Each working folder has a `CONTEXT.md` with its rules and its checks.

| Folder | What it holds | Contract |
|---|---|---|
| `worker/` | All backend logic, migrations and tests | [worker](worker/CONTEXT.md) |
| `dashboard/` | React 19 + Vite single-page app | [dashboard](dashboard/CONTEXT.md) |
| `extension/` | Chromium Manifest V3 popup and autofill | [extension](extension/CONTEXT.md) |
| `docker/` | Self-host runtime: Node server wrapping the Worker | [docker](docker/CONTEXT.md) |
| `ios/` | Native SwiftUI app | [ios](ios/CONTEXT.md) |
| `android/` | Native Kotlin + Jetpack Compose app | [android](android/CONTEXT.md) |
| `website/` | Astro Starlight site, built from `docs/` and the README | [website](website/CONTEXT.md) |
| `docs/` | Setup, configuration and security docs, and the roadmap | [shipping](map/shipping.md) |
| `infra/aws/` | CloudFormation template for the AWS side | [change index](map/effects.md) |
| `map/` | Security rules, change index, shipping rules, learnings | [map](map/CONTEXT.md) |

`wrangler.jsonc` and `package.json` in the root are what self-hosters deploy.
`worker/wrangler.jsonc` belongs to the hosted app.

## Every task

1. Open the `CONTEXT.md` of each folder you will change, and the inputs it lists.
2. Read [map/security.md](map/security.md) before you touch `worker/`, `docker/`,
   sign-in on any client, or how mail is handled. Do not weaken a rule in it.
3. Find your change in [map/effects.md](map/effects.md). It lists what else has to
   move with it.
4. Run the checks named in each contract you opened.
5. Follow [map/shipping.md](map/shipping.md) for branches, commits, docs and releases.
6. Add what you learned to the matching file in `map/learnings/`. The format is in
   [map/CONTEXT.md](map/CONTEXT.md).

## Keep it current

If a change adds or renames a top-level folder, an npm script, a CI workflow, a
migration convention or a security rule, update the file that owns that fact in the
same pull request. A stale rule is a bug. `python3 -I map/_tools/links.py . --skip content`
fails when a link or input path no longer exists, and CI runs it on every pull request.
