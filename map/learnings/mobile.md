# Learnings: iOS and Android

## What Has Worked

**2026-12-28: iOS build image**
- Observation: `macos-latest` still ships Xcode 26 while Apple requires the iOS 27 SDK from April 2027. The `xcode-27` image also has a release candidate installed, which picking the newest version could select.
- Action: Read the runner image's own list before changing Xcode, use the image's default Xcode in both iOS workflows, and look for SDK warnings in the TestFlight upload log.
- Confidence: high

## What Has Failed

**2026-08-01: iOS nested security sheets**
- Observation: Presenting the shared fresh-auth sheet while an MFA sheet is still dismissing can strand the pending continuation or make SwiftUI reject the second presentation.
- Action: Queue fresh auth without presenting it, dismiss the active MFA sheet, and present from that sheet's `onDismiss`; defer reopening MFA UI until the fresh-auth sheet has dismissed.
- Confidence: high

**2026-08-01: iOS API stubs**
- Observation: Broad URLProtocol fallback responses in `SecurityFeatureTests.swift` can make later requests decode the response model from an earlier endpoint.
- Action: Stub every endpoint in multi-request iOS tests by exact URL path and return a response matching that endpoint's decoded type.
- Confidence: high
