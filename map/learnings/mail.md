# Learnings: receiving, forwarding, replying and sending

## What Has Worked

**2026-12-28: PGP forwarding**
- Observation: OpenPGP.js picks keys by date, so passing the time a key was added lets it keep encrypting after it expires. It adds about 150 KB compressed to the Worker bundle.
- Action: Keep the dynamic import in `lib/mail/pgp.ts`, pass `addedAt` as the date, and check output with real `gpg --decrypt` when the MIME wrapping changes.
- Confidence: high

**2026-12-28: Mail send failures**
- Observation: A send that was refused before leaving can release its delivery claim and quota at once, but a lost connection may have been accepted, and releasing those sends the message twice.
- Action: Throw `MailTransientError(message, true)` only when the provider certainly did not take the message, and leave every other failure fenced.
- Confidence: high

**2026-12-28: Public-server limits**
- Observation: Limits counted from `events` or `aliases` reset when a user deletes rows, and `reply.ts` mutes an alias for 24 hours whenever no hourly cap explains a refusal.
- Action: Count from `user_mail_activity`, and rule out every new cap before the distinct-recipient mute.
- Confidence: high

**2026-10-06: Mail provider documentation**
- Observation: External-gateway reception requires both provider selection and the separate listener-enable switch, while its TLS files and trusted handoff network live outside the base Compose stack.
- Action: Document provider choice, listener activation, private network/TLS mounts, verdict metadata, and queue retry checks together; keep the sample environment executable rather than listing isolated variables.
- Confidence: high

## Patterns and Preferences

**2026-10-03: Mail-provider DNS verification**
- Observation: Global-domain, wildcard, and personal-subdomain MX checks must share one resolved inbound target, while SPF verification needs an independently resolved outbound provider include.
- Action: Resolve D1 override → environment → SES-compatible defaults in one settings helper, and compare parsed MX hosts and SPF mechanisms exactly rather than with substring matching.
- Confidence: high

## What Has Failed

**2026-12-28: Dependency overrides and mail parsing**
- Observation: postal-mime 4.1.1 and later keep white space in header names, npm 10 rejects overrides nested under `vitest-pool-workers`, and Miniflare v4 needs overrides for sharp, undici and ws.
- Action: Keep postal-mime at `~4.0.x` until `inbound-hardening.test.ts` passes on the newer version, and validate lockfiles with npm 10 and 11.
- Confidence: high

**2026-12-28: Building forwarded mail**
- Observation: mimetext throws when a message has no Subject, SES error text contains email addresses, and patterns that backtrack on sender-controlled text can stall the Worker.
- Action: Always set a Subject, store errors through `errorDetail`, and use plain string steps for untrusted headers.
- Confidence: high

**2026-12-29: Setup doctor and shared buckets**
- Observation: A dev and a production receipt rule can store mail in the same bucket, so the first rule with that bucket may belong to another instance.
- Action: Pick the receipt rule by domain, then by topic, never by bucket alone.
- Confidence: high

**2026-12-28: SES receipt rules**
- Observation: A separate SNS action bounces mail over 150 KB, and a bare-domain recipient does not match its subdomains.
- Action: Notify from the S3 action, and list both `example.com` and `.example.com` as recipients.
- Confidence: high

**2026-12-28: Cloudflare Email sending**
- Observation: Cloudflare refuses a whole message over a single header it does not accept, and its local simulator is stricter than the binding.
- Action: Filter headers in `lib/mail/cloudflare-mail.ts`; a handler that gives up reports through `delivery.failure`.
- Confidence: medium
