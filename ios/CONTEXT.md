# ios: the iPhone app

One job: the native SwiftUI app. It is the reference design for mobile, and the owner
wants its look kept. User instructions are in [README.md](README.md).

## Inputs

- Reference (every run): `map/learnings/mobile.md`
- Reference (every run): `map/effects.md`
- Reference (sign-in changes): `map/security.md`
- Reference (sign-in changes): `map/learnings/auth.md`

## Rules

- It talks to the Worker in bearer-token mode (`X-Auth-Mode: token`). Keep
  `APIClient.swift` and Android's `ApiClient.kt` in feature parity.
- The Xcode project is generated from `project.yml`, which also holds the team ID.
- Passkey login requires a paid Apple team (Associated Domains). On a personal team,
  strip `CODE_SIGN_ENTITLEMENTS` locally to sideload, and never commit that strip.
- `ios.yml` and `testflight.yml` use the default Xcode of an image with the iOS 27 SDK. Keep
  the two the same. Pull request tests, betas and releases run on the smallest Namespace
  Mac, billed by the minute. Fork pull requests use GitHub's free Macs.
- `testflight-distribute.yml` puts each uploaded build in the public TestFlight group. It
  finds the upload by the names of the TestFlight and Release workflows.

## Check

`xcodegen generate`, then the xcodebuild tests pass on a simulator. Without a Mac, rely
on `.github/workflows/ios.yml`, which builds and tests on one.
