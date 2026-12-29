# Contributing

Thanks for helping. Useful contributions, roughly in order of how much they help:

1. **Trying to self-host it and telling us where you got stuck.** Use the
   [self-hosting help form](https://github.com/cuttlepost/cuttlepost/issues/new/choose),
   even if you solved it yourself. Setup is the hardest part of this project.
2. **Bug reports** with steps to reproduce.
3. **Fixes and docs.** Small pull requests can go straight in.
4. **Features.** Please open an issue first. The [roadmap](docs/ROADMAP.md) lists
   what is planned and a few things that were considered and turned down.

Security problems go through [private reporting](SECURITY.md), never a public issue.

## Set up

You need Node.js 24 or newer. No Cloudflare or AWS account is required to run the
tests or the dashboard.

```bash
# Worker: tests run in the real Workers runtime
cd worker && npm ci && npm test && npx tsc --noEmit

# Dashboard: the build includes the type check
cd dashboard && npm ci && npm run build

# Browser extension
cd extension && npm ci && npm test && npm run build
```

To run the app locally, copy `worker/.dev.vars.example` to `worker/.dev.vars`,
fill in local values, then:

```bash
cd dashboard && npm run build
cd ../worker
npx wrangler d1 migrations apply DB --local --env=""
npx wrangler dev --env=""
```

Or get a throwaway instance full of demo data, with no configuration at all:

```bash
npm ci --prefix website
node website/scripts/screenshots.mjs --keep
```

That needs Playwright, which the script finds in your global npm packages.

The mobile apps have their own guides: [iOS](ios/README.md) and
[Android](android/README.md).

## Pull requests

- Branch from `main` and open the pull request against `main`.
- Keep it to one change. Unrelated clean-up is easier to review separately.
- Add a test in `worker/test/` for every change in Worker behaviour.
- Update the docs in the same pull request when users would notice the change.
- Use [conventional commits](https://www.conventionalcommits.org/)
  (`fix(email): …`, `feat(worker): …`) and say why in the body.
- Database changes go in a new numbered file in `worker/migrations/`. Never edit an
  existing one.
- Some changes have to be made in several places at once, such as a new runtime
  setting. [map/effects.md](map/effects.md) lists them, and
  [map/security.md](map/security.md) holds the security rules that must not be
  weakened.
- Each folder has a `CONTEXT.md` with its layout, rules and checks. They are written
  for AI tools but are the best summary of the codebase for people too. Start at
  [AGENTS.md](AGENTS.md).

If you change how the dashboard looks, refresh the pictures with
`node website/scripts/screenshots.mjs`.

## Using AI tools

Much of this project was written with AI coding tools, so using them is fine. You
are responsible for what you submit: run it, understand it, and be ready to answer
questions about it. Say so in the pull request if a tool wrote most of it.

## Conduct and licence

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
Contributions are licensed under the project's [MIT licence](LICENSE).
