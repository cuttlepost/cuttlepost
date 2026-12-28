# Learnings: iOS and Android

## What Has Failed

**2026-08-01: iOS nested security sheets**
- Observation: Presenting the shared fresh-auth sheet while an MFA sheet is still dismissing can strand the pending continuation or make SwiftUI reject the second presentation.
- Action: Queue fresh auth without presenting it, dismiss the active MFA sheet, and present from that sheet's `onDismiss`; defer reopening MFA UI until the fresh-auth sheet has dismissed.
- Confidence: high

**2026-08-01: iOS API stubs**
- Observation: Broad URLProtocol fallback responses in `SecurityFeatureTests.swift` can make later requests decode the response model from an earlier endpoint.
- Action: Stub every endpoint in multi-request iOS tests by exact URL path and return a response matching that endpoint's decoded type.
- Confidence: high
