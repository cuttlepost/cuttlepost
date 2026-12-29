# Branches, commits, docs and releases

## Inputs

- Reference (every run): `map/learnings/shipping.md`

## Branches and commits

- Use short-lived branches based on current `main` and open pull requests directly to
  `main`. Keep `main` releasable; do not push commits to it or merge a pull request
  before CI is green. Use another base branch only when the task explicitly requires one.
- Do not put the owner's full name, email address or other personal details in the repo,
  the website or the apps. Use the GitHub handle `tilianb` where a name is required.
- Conventional commits (`feat(worker): …`, `fix(email): …`). Bodies explain *why*. No AI
  co-author trailers.
- Run the Worker, dashboard, extension and Docker checks before committing. CI runs them
  too. There is no lint step beyond tsc.

## Docs

User-visible behavior and changes to APIs, configuration, security, deployment, or setup
must update their source docs (`README.md`, `docs/`, and `CHANGELOG.md` when
release-facing) in the same pull request. The website syncs those sources; never
hand-edit `website/src/content/docs/`.

## Releases

1. Tag only validated commits on `main`. Patch releases must not contain new features.
2. Before tagging, update `CHANGELOG.md`, the Worker, dashboard and extension versions
   and lockfiles, `extension/manifest.json`, Android `versionName` and a higher
   `versionCode`, and the iOS baseline versions in `project.yml`.
3. Write GitHub release notes for users, not a raw commit list: start with a short
   summary, group changes under descriptive headings, explain user-visible behavior and
   security impact in plain language, include an **Upgrade Notes** section covering
   migrations and config changes (or say there are none), and end with the full
   comparison link. Use the v1.1.0 release notes as the quality baseline. Do not leave
   the auto-generated notes as the published release description.
4. After tagging, verify the GitHub release notes, APK, Chromium extension ZIP,
   TestFlight upload, the **TestFlight public beta** run, and GHCR / Docker Hub images
   before calling the release complete.

## Check

`node worker/scripts/validate-release.mjs` passes before a release tag is created.
