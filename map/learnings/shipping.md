# Learnings: releases, CI, dependencies and docs

## What Has Worked

**2026-12-29: Public TestFlight link**
- Observation: Uploading a build does not add it to an external group. The public link turned testers away because its group had no builds, while every upload job was green.
- Action: Check the public link itself after a release, and that the TestFlight public beta run succeeded.
- Confidence: high

**2026-12-29: Renaming identifiers**
- Observation: A trusted header read under two names can be forged: a proxy that overwrites only the old name lets a visitor send the new one. Names that locate data, such as a volume, a Miniflare database or a key alias, open an empty store when they change.
- Action: Write the new name and read both, reject values that disagree, and leave names that locate data alone.
- Confidence: high

**2026-12-29: Rewriting published history**
- Observation: A rewrite of `main` leaves tags, other branches, pull request refs and bot comments pointing at the old commits. Moving a release tag starts the Release workflow again.
- Action: Rewrite every ref from one backup in the same run, pause the Release workflow while tags move, and check old and new trees differ only where intended.
- Confidence: high

**2026-12-29: Privacy claims**
- Observation: Cloudflare Web Analytics can be on for a zone while the dashboard's CSP blocks its script, and server-rendered pages outside the dashboard loaded Google Fonts.
- Action: Before writing "no tracking", check the zone's Web Analytics setting and search `worker/src` for external URLs, not only `dashboard/`.
- Confidence: high

**2026-12-28: Moving source files**
- Observation: Building the Worker with `wrangler deploy --dry-run --minify --outdir` before and after a move gives byte-identical output when only paths changed. The guard in `mail-outbound.test.ts` names its allowed files by path.
- Action: Compare the two bundles after a move, and update that guard to the exact new paths, never a looser pattern.
- Confidence: high

**2026-08-03: Release image tag consistency**
- Observation: Applying `latest` during branch publication lets it diverge from the stable SemVer image published later by the reusable release workflow.
- Action: Apply mutable stable aliases such as `latest` in the same manifest operation as validated release tags, and keep branch aliases separate.
- Confidence: high

**2026-08-03: Release-validator test performance**
- Observation: Release-validator cases that pass `--previous-tag=` never execute Git history lookups, so initializing and committing a fixture repository only adds subprocess overhead.
- Action: Create Git history only for release-validator cases that exercise automatic previous-tag discovery.
- Confidence: high

## Patterns and Preferences

**2026-12-28: Wording and comments**
- Observation: The owner wants visible text, docs and code comments checked against the antislop rules (github.com/miqdadbadjuber/anti-slop).
- Action: Use no em dashes or banner comments, keep a comment to one or two lines, and leave API error strings alone because the native apps match them.
- Confidence: high

**2026-12-28: Site and local demo**
- Observation: Astro drops a newline before an inline tag, and `wrangler dev` reads a developer's own `.dev.vars` unless `--env-file` names another file.
- Action: Write `{" "}` before inline tags in `.astro` files, and pass an empty `--env-file` in scripts that start a demo Worker.
- Confidence: high

**2026-10-06: External review integrations**
- Observation: The external PR review app was removed, leaving its repository configuration and review guidance unused.
- Action: Remove configuration for uninstalled review integrations; add app-specific files only while the corresponding integration is active.
- Confidence: high

**2026-12-29: Free Macs that never arrive**
- Observation: GitHub cancels a macOS job that gets no machine within 15 minutes. That failed 4 iOS runs in two days, and a release waits on TestFlight.
- Action: Run iOS pull request tests, betas and releases on Namespace's 4x7 Mac (US$0.06 a minute), once per change, with a time limit and no paid cache volume. Tests take about 1 minute and an upload about 2. Fork pull requests and everything else stay on free runners.
- Confidence: high

**2026-10-06: GitHub Actions runner cost**
- Observation: Namespace runner usage costs more than the performance benefit for this public repository, including Android, CodeQL, Docker, iOS, and release jobs.
- Action: Use GitHub-hosted runners for every workflow except iOS (see 2026-12-29); keep the Docker platform matrix native by pairing `ubuntu-latest` with `ubuntu-24.04-arm`.
- Confidence: high

**2026-09-28: Maintenance release preparation**
- Observation: The release validator requires synchronized versions across Worker, dashboard, extension, Android, and iOS, plus an Android version code greater than the previous stable tag.
- Action: Update every validator-owned version surface together, open the short-lived branch directly against `main`, and run `validate-release.mjs` before creating the release tag. Keep CI, Dependabot, docs links, and publication workflows aligned to `main`; do not maintain a `dev` synchronization job.
- Confidence: high

**2026-09-26: Dependency security updates**
- Observation: Sharp is pinned through overrides in both the Worker and Docker host, so updating only one lockfile leaves the other dependency tree vulnerable; Miniflare's npm `latest` tag currently points to a v5 alpha while v4 remains the stable Docker-host line.
- Action: Update and audit both Sharp overrides together, and keep the production Docker host on the newest stable Miniflare v4 rather than following its prerelease `latest` tag.
- Confidence: high

**2026-09-15: GitHub Actions runtime baseline**
- Observation: A workflow's `setup-node` version does not control JavaScript action runtimes; older Pages upload/deploy and Apple certificate actions still triggered Node 20 warnings after project commands moved to Node 24.
- Action: Keep `upload-pages-artifact` and `deploy-pages` on v5 or newer and `import-codesign-certs` on v7 or newer so every JavaScript action uses Node 24.
- Confidence: high

**2026-09-15: Node runtime baseline**
- Observation: Astro 7.3 pulls `undici` 8, which requires Node 22.19 or newer, while Node 24 is the current LTS and has matching official slim and distroless images.
- Action: Keep CI setup-node pins and all Docker build/runtime stages on Node 24; do not move production to Node 26 until it reaches LTS.
- Confidence: high

**2026-09-15: Grouped dependency updates**
- Observation: `@cloudflare/vitest-pool-workers` 0.22.0 requires Vitest 4.1, so a grouped Dependabot upgrade of the Worker to Vitest 5 makes `npm ci` fail before tests start even though standalone packages can use Vitest 5.
- Action: Keep the Worker on Vitest 4.1 until the Cloudflare pool declares Vitest 5 compatibility; validate grouped updates with `npm ci` in every affected package.
- Confidence: high

**2026-09-08: Amp orb lifecycle hooks**
- Observation: Amp's orb image provides the system `zip` and `unzip` commands required by the extension build, and this repository has no backing services to repair after resume.
- Action: Rely on Amp's built-in tooling and resume behavior rather than maintaining repository hooks that only install those commands or print a no-op message.
- Confidence: high

**2026-08-03: Local PR-check parity**
- Observation: Local PR-check reproduction requires JDK 21, Android SDK 35, a compatible Xcode selected through `DEVELOPER_DIR`, and a Docker-compatible engine; Java/Kotlin CodeQL extraction requires Gradle `--no-daemon` so compilation runs under the tracer.
- Action: Discover the available toolchain locations, export the standard environment variables, ensure the container engine is running, and disable the Gradle daemon when reproducing Java/Kotlin CodeQL.
- Confidence: high

**2026-08-01: Release workflow validation**
- Observation: `docker/client-ip.test.mjs` also enforces release-workflow invariants, including TestFlight triggers and build-number inputs.
- Action: When changing `.github/workflows/testflight.yml`, update and run the Docker test suite in the same change.
- Confidence: high

## What Has Failed

**2026-12-29: Moving the website to another domain**
- Observation: DNS for cuttlepost.com pointed at GitHub Pages before the domain was set in the repository. The address showed a certificate error and lost its redirect.
- Action: Set the custom domain in Settings → Pages first, then change DNS, then redirect the old domain once the new one answers over HTTPS.
- Confidence: high

**2026-12-28: Dependency batches**
- Observation: `@cloudflare/vitest-pool-workers` pins the vitest major for the Worker, and Miniflare 5 needs a new `docker/server.mjs` config. postal-mime 4.1.4+ treats everything after a broken header line as body.
- Action: Keep both majors ignored in `.github/dependabot.yml` until their blockers go, resolve lockfiles with npm 11, and pass `serializeMime(mime)` to PostalMime, never the raw bytes.
- Confidence: high
