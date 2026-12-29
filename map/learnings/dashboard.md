# Learnings: React pages and styles

## What Has Worked

**2026-12-29: Logo and mascot**
- Observation: The letter in the logo turns to mush below about 28 pixels.
- Action: Use the logo beside the name and for app icons, the plain character for tabs and toolbars, and the wink for finished or welcoming moments. Change the drawing in `website/scripts/icons.mjs`, never in the files it writes.
- Confidence: high

**2026-12-28: Merging parallel branches into one stylesheet**
- Observation: Git treats a closing brace shared by two appended CSS blocks as common text, so a kept-both merge can lose one.
- Action: Start appended blocks in `index.css` with a unique comment, and build the dashboard after merging.
- Confidence: high

**2026-10-02: Dashboard field readability**
- Observation: The shared 160px settings-input rule clipped SMTP placeholders and policy dropdowns, while SMTP's inline 360px minimum overflowed mobile cards. Security naming forms also shrank inputs between action buttons.
- Action: Give compound settings responsive full-width fields with persistent labels; wrap naming actions and measure the longest dropdown option at mobile, tablet, and desktop widths.
- Confidence: high

## Patterns and Preferences

**2026-12-28: Dashboard first run**
- Observation: Recovery codes do nothing for an account without a username, and one-time URL fragments (invites) are gone after the first navigation.
- Action: Ask for a recovery username wherever codes are shown, and read fragments during the first render of `Login`.
- Confidence: high

**2026-10-03: Listener size display units**
- Observation: Docker ingress stores its size in bytes, while the admin's instance-wide size field uses 1,048,576-byte MB. An empty listener override selects the 25 MiB default rather than zero.
- Action: Keep listener display units aligned with the instance-wide field, preserve fractional values, and test byte conversion plus empty, discard, and reload behavior.
- Confidence: high

**2026-10-03: Alias query usage counts**
- Observation: The aliases page uses search-specific query results; deriving quota usage from those rows makes the displayed account quota shrink during search.
- Action: Read usage from the account's unfiltered alias query and keep resource-loading failures distinct from empty domain/destination lists.
- Confidence: high

**2026-10-01: Dashboard settings editor ownership**
- Observation: Rebuilding admin setting drafts whenever the parent reloads all control-room data can erase unsaved edits and couples unrelated domain/user refreshes to the editor lifecycle.
- Action: Keep the system-settings draft and reload flow inside its mounted feature section; notify the parent only after a successful save so domain/DNS-derived views receive committed values.
- Confidence: high

**2026-09-28: Dashboard refactor coverage**
- Observation: `worker/test/dashboard-account-binding.test.mjs` executes the dashboard API client against the Worker, while the dashboard CI job only builds and typechecks. That contract coverage does not mount the duplicated fresh-auth flows in `Admin.tsx` and `Settings.tsx` or exercise the shared dialogs' keyboard behavior.
- Action: Retain the Worker account-binding tests and add mounted React interaction tests before extracting fresh-auth continuations or replacing dialog behavior.
- Confidence: high
