# android: the Android app

One job: a hand-written Kotlin/Jetpack Compose mirror of the iOS screens and theme
(package `dev.hidemyemail.app`). User instructions are in [README.md](README.md).

## Inputs

- Reference (every run): `map/learnings/mobile.md`
- Reference (every run): `map/effects.md`
- Reference (sign-in changes): `map/security.md`
- Reference (sign-in changes): `map/learnings/auth.md`

## Rules

- It talks to the Worker in bearer-token mode (`X-Auth-Mode: token`). Keep `ApiClient.kt`
  and iOS's `APIClient.swift` in feature parity.
- A Skip transpilation spike (2026-06-10) was dropped in favor of this native port.
- Builds need JDK 21, which releases use, and Android SDK 35. The code targets Java 17. Find the installed toolchains and set
  `JAVA_HOME`, `ANDROID_HOME` and `PATH`; do not assume a package manager, a fixed
  location or a host-specific setup script.

## Check

`./gradlew :app:assembleDebug` builds. `.github/workflows/android.yml` runs the build,
lint and unit tests.
