# Learnings: autofill and the popup

## What Has Worked

**2026-12-29: Checking the built extension in a browser**
- Observation: Chrome for Testing loads `dist/` with `--load-extension`. The worker rejects popup messages when `popup.html` is open in a tab, because the sender then has a tab.
- Action: Test the inline button on a local page with `--host-resolver-rules` pointing the server at a mock. Open the popup with `chrome.action.openPopup()`, not in a tab.
- Confidence: high

**2026-09-06: Open-shadow autofill integration**
- Observation: Document hit-testing reports a shadow input's host, whose rectangle was incorrectly classified as a competing overlay. Document subtree observers also miss label changes within shadow roots.
- Action: Exclude the target's shadow-host ancestor chain from overlay collisions and observe that chain's roots while the target is active. Verify with rendered web-component fields, not only mocked focus paths.
- Confidence: high

**2026-08-01: Extension autofill-overlay coexistence**
- Observation: The content script recognizes 1Password's `com-1password-button` directly, while Bitwarden-style closed-shadow controls require guarded `[popover='manual']` and geometry/hit-testing; tests require foreign controls to remain untouched.
- Action: Resolve inline-control collisions by moving or hiding Cuttlepost's host only, and keep the fixed-position host hidden until its first valid coordinates are calculated.
- Confidence: high

## Patterns and Preferences

**2026-09-06: Autofill library evaluation**
- Observation: DuckDuckGo Autofill offers Apache-2.0 email matching and form fixtures, but its package entry starts DuckDuckGo-specific device adapters rather than exposing a standalone detector. Cuttlepost already implements composed focus paths, native-setter filling, and overlay collision handling.
- Action: Prefer selective, attributed detection rules and regression fixtures over importing the full DuckDuckGo runtime or migrating extension frameworks solely for autofill; preserve explicit-click generation and avoid GPL Bitwarden code in the MIT extension.
- Confidence: high

## What Has Failed

**2026-09-06: Extension pending fills**
- Observation: Generation can finish after a page script changes the target value or keyboard focus leaves the inline chooser; bubbling events alone also stop at page-owned shadow roots.
- Action: Recheck the target value and chooser lifetime before filling, and dispatch composed fill events so outer form listeners observe the update.
- Confidence: high
