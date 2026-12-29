# Learnings: D1, settings and tests

## What Has Worked

**2026-12-29: Public endpoint called from the website**
- Observation: A public route has to be mounted above the session guard and listed in its exempt paths, and the dashboard's CORS allowlist sends credentials.
- Action: Give a route that another site calls its own CORS rule without credentials, and test the preflight from an origin that should be refused.
- Confidence: high

**2026-12-28: Dashboard speed**
- Observation: Slow pages came from the distance between the Worker and D1, not from CPU or bundle size. Observability logs showed 290 ms per query and 3 to 14 ms of CPU, and `/api/config` made eight queries in a row.
- Action: Compare wall time with CPU time in the Worker logs before optimising, and count database trips. Smart Placement needs steady traffic from several places, so set an explicit `placement.region`.
- Confidence: high

**2026-12-28: Blank settings**
- Observation: A saved blank setting now switches the environment value off, while `null` removes the override. Older versions saved blanks that meant "use the environment".
- Action: Send `null` from the dashboard to go back to the environment, and add a migration when the meaning of stored values changes.
- Confidence: high

**2026-12-28: New tables that reference users**
- Observation: A foreign key to `users` makes admin deletion and the purge cron fail until `hardDeleteUser` in `lib/purge.ts` cleans the table.
- Action: Extend `hardDeleteUser` in the same change and test both the admin delete and the cron.
- Confidence: high

## What Has Failed

**2026-12-28: Running worker tests in shards**
- Observation: `validate-release.test.mjs` fails under the workerd pool because it needs Node.
- Action: Run it with `vitest.validator.config.mjs`, and exclude it when calling `vitest run` directly.
- Confidence: high
