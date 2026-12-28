# Learnings: self-host runtime and mail gateway

## What Has Worked

**2026-10-06: Reference gateway handoff**
- Observation: smtp-server copies callbacks onto the server instance during construction; replacing `server.options.onMailFrom` later leaves the socket handler unchanged. Gateway and app queues also need independent keys and backup ownership.
- Action: Verify admission through real SMTP sockets, change the live handler when adapting the shared ingress, and document the separate gateway volume/key plus verified private TLS handoff.
- Confidence: high

**2026-10-03: Docker mail port independence**
- Observation: Providers often allow inbound TCP 25 while blocking outbound TCP 25, so one SMTP-port switch cannot represent the deployment capability.
- Action: Configure receiving and sending independently; allow built-in inbound 25 with SES/provider SMTP on 587/465, and keep direct outbound 25 optional with a durable encrypted queue.
- Confidence: high

**2026-10-01: SMTP-only host startup**
- Observation: The Docker host passed undefined SES bindings to Miniflare in SMTP-only mode, and its static-assets routing intercepted internal SMTP configuration requests before the Worker ran.
- Action: Exercise actual host startup without SES credentials; keep internal dispatch paths Worker-first while blocking them at the public HTTP listener.
- Confidence: high

## Patterns and Preferences

**2026-10-06: Gateway image packaging**
- Observation: The owner chose to track a dedicated gateway image as roadmap work, with Rspamd and ClamAV kept as separate Compose services rather than bundled processes.
- Action: Keep the current app-image gateway entrypoint until that work ships; the future image should exclude dashboard/Worker/Miniflare dependencies and follow app release tags and multi-architecture publication.
- Confidence: high

**2026-09-30: Docker mail transport boundaries**
- Observation: Miniflare service bindings can target a Node fetch handler, allowing raw-MIME SMTP submission without a public arbitrary-send endpoint; inbound SMTP still needs a trusted public MTA because Workers cannot listen for TCP.
- Action: Keep inbound and outbound configuration independent, resolve explicit D1 overrides before environment defaults, and preserve uncertain-acceptance send fences across retries.
- Confidence: high
