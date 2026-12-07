# Gate G5: enabling live scanning

Status: **BUILT, DISABLED.** `FEATURE_LIVE_SCAN_ENABLED` defaults to `false`. Nothing in the live-scan code path sends traffic to a customer site until every item below is signed off and the flag is set to exactly `true`. The flag alone is not enough: the guard also needs a verified target, an organisation opt-in and a recorded acknowledgement (see "What the code enforces").

Source of truth for the design: `docs/05` (threat T13), `docs/10` section 5.10, `docs/12` Phase 5. This file is the sign-off checklist for the safety layer (`apps/api/src/live-targets`, migration `0027`). It makes no claim about what is lawful; the legal items are for counsel.

## What the code enforces (all of it must hold, checked in this order)

1. `FEATURE_LIVE_SCAN_ENABLED === 'true'` (exact string; anything else is off).
2. No global kill switch (`LIVE_SCAN_GLOBAL_KILL` env or the `live_global_kill` row).
3. No organisation kill switch.
4. Organisation opted in (an **owner** switched live scanning on).
5. A recorded G5 acknowledgement of the **current** text and version (`live_gate_acks`, append-only; changing the text or `G5_ACK_VERSION` invalidates older acknowledgements).
6. Target belongs to the organisation (row-level security plus explicit `org_id`).
7. Target verified and inside the re-verify window (30 days, evaluated at read time).
8. Run kind allowed for the verification method: load and ZAP runs need **file** verification (proof of control of the web server), DNS TXT proof alone only allows Lighthouse.
9. Host name is not internal and **every** resolved address is public global-unicast (private, loopback, link-local, cloud metadata, CGNAT, multicast, reserved, IPv4-mapped IPv6, NAT64, 6to4 and Teredo are refused). One bad answer among good ones refuses the target.
10. Requested load is within the effective caps (the minimum of platform hard cap, run-kind cap, org override and target override). Above the cap is **refused**, not clamped.
11. Concurrency (2 per org, 1 per target), cooldown (5 minutes per target) and daily frequency (12 per target, 40 per org).

Every decision, allowed or refused, is written to `live_audit` (who, when, target, fixed reason code). Ownership attempts are also kept in `live_verification_attempts` with the resolved IPs as evidence, and are rate limited to 10 per target per hour.

### DNS rebinding defence (three layers)

1. `resolveAndPin` resolves the name once, requires all answers to be public, and stores one IP on the lease.
2. The worker connects **only** to that IP (Host header and TLS SNI stay the real name). `createPinnedLookup` makes any library DNS call return only the pinned IP, re-checked on each use.
3. `assertPeerIsPinned` compares the socket's real peer address with the pinned IP and aborts on any difference.
Redirects are followed only within the same origin and at most 3 hops; any other host, port or scheme is refused (to scan a redirect destination, add it as its own verified target). TLS verification stays on.

The worker container network policy (5b) must **independently** block RFC1918, link-local and metadata egress. The code layers above are not a substitute for network policy.

### Kill switch

- Org: any member can switch it **on**, only an owner can switch it **off**. Global: platform operator only (`POST /v1/internal/live-operator/global-kill`, header `x-operator-token`, 404 when `LIVE_OPERATOR_TOKEN` is unset), or the `LIVE_SCAN_GLOBAL_KILL` env lever if even that route is unreachable.
- Turning a switch on flips every `authorized` or `running` lease to `killed` in one SQL function call (final state, enforced by trigger).
- Queued jobs: the live worker must call `authorize` when the job **starts**, not when it is enqueued, so a queued job is refused after a kill.
- Running jobs: workers must heartbeat every 5 seconds; `stop: true` (or three missed or failed heartbeats) means stop sending traffic immediately.

## Sign-off checklist

Each line needs an owner, a date and evidence (link or file). Until all are ticked, the flag stays `false` in every environment, including production.

### Legal (counsel)

- [ ] **k6 licence (AGPL-3.0).** Decide the packaging: k6 runs only as a separate process or container started by our worker, is not linked into our code, and any modifications are published as the licence requires. Confirm that offering k6-driven tests as a hosted service does not trigger source-disclosure obligations for our own code under AGPL network-use terms. Record the exact k6 version and image digest used. (TODO(pin on first install): version and digest.)
- [ ] **OWASP ZAP licence and packaging.** Confirm the licence of the exact ZAP image and add-ons we ship (Apache-2.0 is the project's stated licence; verify per add-on), attribution requirements, and that we use the **baseline (passive)** mode only. Active attack scans are out of scope until a separate review. (TODO(pin on first install): version and digest.)
- [ ] **Lighthouse / Chromium** redistribution terms for the worker image.
- [ ] **Terms of Service and Acceptable Use.** Clauses that (a) the customer warrants ownership or authorisation of every target, (b) live scans send real traffic and may degrade a fragile site, (c) the customer is responsible for notifying their hosting or CDN provider where that provider requires notice, (d) we may suspend live scanning at any time, (e) prohibited targets (third-party sites, government or critical infrastructure the customer does not control). Counsel to confirm the **acknowledgement text** in `packages/shared/src/live-targets.ts` (`G5_ACK_TEXT`). Any text change requires a `G5_ACK_VERSION` bump.
- [ ] **Computer-misuse and unauthorised-access exposure** in each launch jurisdiction, and whether domain-ownership proof plus attestation is sufficient authorisation evidence. (Jurisdiction review, per docs/05.)
- [ ] **Data handling for runtime results**: what is stored from a live run (timings, headers, screenshots?), retention, and whether responses may contain personal data of the customer's end users.
- [ ] **Abuse and complaint process**: contact point and response time when a third party reports traffic from our scanner; published source IP ranges or user-agent for allow-listing.

### Engineering evidence

- [ ] Migration `0027` applied; `live_set_global_kill` and `live_kill_leases` owned by the migrator role; confirm `audit_app` cannot write `live_global_kill` directly.
- [ ] All `live-targets` specs green (unverified rejected, private and metadata rejected, rebinding, caps, cooldown, kill switch on queued and running leases).
- [ ] Live-safety suite from docs/10 section 5.10 green against a real database and real DNS in a test environment (these specs use fakes; this step is the real-network proof).
- [ ] **Egress policy test:** from the live worker container, connections to `169.254.169.254`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.1` and the compose network all fail at the network layer.
- [ ] **Kill switch drill** with a real running job: stop observed at the worker within 2 heartbeats; recorded in `live_audit`.
- [ ] Internal routes (`/v1/internal/*`) are blocked at the reverse proxy for public traffic; `LIVE_OPERATOR_TOKEN` is stored as a secret and rotated.
- [ ] Hard caps in `LIVE_HARD_CAPS` and the abuse limits reviewed against the plan definitions (owner decision).
- [ ] Monitoring and alert on `run_refused` spikes, `heartbeat_lost`, and any lease running past its cap.
- [ ] Incident playbook entry for "live scan abuse report" including how to flip the global switch.

### Product

- [ ] The UI says in plain words that live scanning is off by default, what turning it on means, and shows the exact acknowledgement text the owner agreed to.
- [ ] Runtime results are labelled with environment and date; a live check that did not run is shown as **not assessed**, never as passed.

## How to enable (only after sign-off)

1. Set `FEATURE_LIVE_SCAN_ENABLED=true` in the target environment.
2. An organisation **owner** opts in and confirms the acknowledgement in Settings.
3. The owner adds a target and proves ownership (file method for load or ZAP runs).
4. To stop: org kill switch (any member), global kill switch (operator), or set `FEATURE_LIVE_SCAN_ENABLED=false`. Running jobs stop at their next heartbeat in every case.

## Known limits and open questions

- Per-host limits are **per organisation**. Two organisations that both verify the same host (both legitimately control it, or one of them controls a shared parent domain) each get their own limits. A cross-tenant per-host cap would need a non-tenant table and a decision on privacy.
- DNS TXT proves control of a DNS zone, not of the server; that is why it only allows Lighthouse.
- A target behind a CDN or WAF may block or rate-limit our scanner; this is the customer's configuration to manage and is not detected here.
- Allowed ports are 80, 443, 8080, 8443 (`ALLOWED_TARGET_PORTS`); adding a port is a reviewed code change.
- The hard caps and abuse limits are conservative first values, not tuned numbers.
