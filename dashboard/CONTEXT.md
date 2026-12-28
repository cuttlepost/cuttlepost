# dashboard: the web app

One job: the React 19 + Vite single-page app in TypeScript. Radix dialogs, TanStack
Query, and hand-written CSS in `src/index.css`.

| Path | What lives there |
|---|---|
| `src/pages/` | One file per page; `admin/` and `settings/` hold the sections of those pages |
| `src/components/` | Pieces that know about aliases, accounts or keys |
| `src/ui/` | Generic dialogs, notices, buttons and toasts |
| `src/queries/` | Cached data shared between pages |
| `src/security/` | The fresh-auth flow |
| `src/lib/` | Helpers |
| `test/`, `*.test.tsx` | Vitest + jsdom tests, in `test/` and next to the source |
| `e2e/` | Browser checks with synthetic API fixtures, no external mail |

## Inputs

- Reference (every run): `map/effects.md`
- Reference (every run): `map/learnings/dashboard.md`
- Reference (sign-in, fresh auth or recovery changes): `map/security.md`
- Reference (sign-in, fresh auth or recovery changes): `map/learnings/auth.md`

## Rules

- Data that pages share goes through `useResource` (`queries/resources.ts`), which shows
  the cached copy and refreshes it. Pages load through `lazyPage`. The sign-in page must
  not wait for any request.
- Alias query keys include the account ID. Clear caches on account reset; do not retry
  auth errors or mutations automatically.
- Use the shared `security/FreshAuth.tsx` continuation and the Radix dialogs. Preserve
  cancellation, unmount fencing and focus restoration.
- An error users can see needs plain wording in `lib/errors.ts`.
- A new runtime setting gets its row in `pages/admin/SystemSettingsSection.tsx`.
- Import from `worker/src/contracts/` as types only.

## Check

`npm ci && npm test && npm run build` passes; the build includes tsc. For interaction
changes, also `npx playwright install chromium && npm run test:browser`. After a visible
change, run `node website/scripts/screenshots.mjs` from the root to refresh the README and
website images (needs `npm ci` in `worker`, `dashboard` and `website`).
