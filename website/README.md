# Cuttlepost website

The landing page and documentation at **<https://cuttlepost.com/>**,
built with [Astro Starlight](https://starlight.astro.build/) and published to GitHub
Pages.

| What | Where |
|---|---|
| Landing page (site home) | `src/pages/index.astro`, `src/styles/landing.css` |
| Documentation | Generated from the repository's markdown, see below |
| Docs colours and fonts | `src/styles/docs.css`, `src/styles/fonts.css` |
| Screenshots and social image | `docs/assets/` in the repo root, see below |

The landing page uses the dashboard's colours and typefaces. It loads nothing from
other hosts and has no analytics; keep it that way. The comparison table is only
there; the root `README.md` links to it.

## Single source of truth

The docs are **not** authored here. `scripts/sync-docs.mjs` generates the
content collection from the repository's own markdown so there's nothing to
keep in sync by hand:

| Source | Page |
|---|---|
| `docs/GETTING_STARTED.md` | Getting started |
| `docs/DEPLOY.md` | Cloudflare deployment |
| `docs/AWS_SES_SETUP.md` | AWS SES setup |
| `docs/MAIL_PROVIDERS.md` | Mail providers |
| `docs/CONFIGURATION.md` | Configuration |
| `docs/API.md` | API |
| `docs/TROUBLESHOOTING.md` | Troubleshooting |
| `docs/SECURITY.md` | Security notes |
| `docs/BROWSER_EXTENSION.md` | Browser extension |
| `docs/ROADMAP.md` | Roadmap |
| `CHANGELOG.md` | Changelog |

Only the files in this list are published.

The sync step strips each file's leading `#` heading (Starlight renders the
title from frontmatter) and rewrites repo-relative links: to other doc pages
when the target is also published, otherwise to GitHub (so nothing 404s). The
generated `src/content/docs/`, `src/assets/synced/`, `public/assets/` and
`public/favicon.svg` are git-ignored.

To add a page, extend the `PAGES` table in `scripts/sync-docs.mjs` and the
`sidebar` in `astro.config.mjs`.

## Screenshots

One command rebuilds every product picture and the social image, from the repo root:

```bash
node website/scripts/screenshots.mjs
```

It needs `npm ci` to have been run in `worker/`, `dashboard/` and `website/`, and
Playwright with Chromium installed globally (it is not a dependency of this project).
The script builds the dashboard, starts a temporary local instance on port 8804 with
made-up `example.com` data, takes the pictures and deletes the instance. It doesn't
read your `.dev.vars` or touch a real account.

Views are opened by hash route (`#aliases`, `#stats`, `#settings`) and sign-in uses the
`#login-pw` field, so the script survives a redesign as long as those stay. Demo data
is at the top of the file. `--keep` leaves the demo instance running for you to explore,
`--og-only` just redraws the social image from `scripts/og.html`, and
`SCREENSHOT_PORT` changes the port.

## Develop

```bash
cd website
npm install
npm run dev      # runs sync-docs, then astro dev
```

`npm run build` does the same before `astro build`.

## Deploy

`.github/workflows/docs.yml` builds and publishes on every push to **`main`**
that touches `website/`, `docs/`, `CHANGELOG.md`, or the workflow
itself. Publishing from `main` keeps the public site
aligned with that branch; "Edit page" links also target `main`. Enable it once in
**repo Settings → Pages → Source: "GitHub
Actions"**.

### Use a custom domain

The site uses `cuttlepost.com`, and `hidemyemail.dev` redirects to it. To set
this up again, or for a fork:

1. In **Settings → Pages**, set the custom domain. The site uses the name without
   `www`. Do this before the DNS change, or the address shows a certificate error
   until you do.
2. Point `www` to `cuttlepost.github.io` with a `CNAME` record, and the bare domain to
   GitHub's [four `A` addresses](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site).
   On Cloudflare, set them to **DNS only**. Leave the `MX` records alone.
3. Run the **Docs** workflow again. It asks GitHub for the site's address, so
   links and page addresses follow without a code change.
4. When GitHub has issued the certificate, turn on **Enforce HTTPS**.

GitHub redirects the old address to the new one. To build for another address
locally, set `SITE_URL`, for example `SITE_URL=https://www.example.com/ npm run build`.
