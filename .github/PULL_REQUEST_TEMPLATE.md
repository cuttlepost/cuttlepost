## What and why

<!-- What does this change, and what problem does it solve? Link the issue if there is one. -->

## How you checked it

<!-- Tests you added or ran, and anything you tried by hand. Screenshots for visual changes. -->

## Checklist

- [ ] Worker behaviour changes have a test in `worker/test/`
- [ ] `npm test` and `npx tsc --noEmit` pass in `worker/`, and `npm run build` passes in `dashboard/` (for the parts I touched)
- [ ] Docs are updated if users or operators would notice this
- [ ] New settings, migrations and auth changes follow [the security rules](https://github.com/cuttlepost/cuttlepost/blob/main/map/security.md) and [the change index](https://github.com/cuttlepost/cuttlepost/blob/main/map/effects.md)
- [ ] No real email addresses, tokens or account IDs in code, tests or screenshots
