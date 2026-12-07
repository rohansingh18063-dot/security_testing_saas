# D-2026-39: Live-target tier: guard, runners and gate G5 (Phase 5a, 5b, 5c)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-39
Date: 2026-12-02
Decision:
  1. Live scanning (Lighthouse, ZAP baseline PASSIVE only, axe crawl, k6 load) is OFF by default: FEATURE_LIVE_SCAN_ENABLED=false answers 503. Targets must be registered and verified (ownership proof), re-verified every 30 days, restricted to allowed ports (80, 443, 8080, 8443) and checked by a guard that rejects loopback, private, link-local, metadata and unverified targets and pins the resolved IP (DNS rebinding). Migrations 0027 (targets, leases, kill switch) and 0028 (six append-only result tables).
  2. Every run needs a lease carrying the same `audit_id`; org opt-in with an ownership attestation (G5_ACK_TEXT); hard caps on load and rate; a global and per-org kill switch (heartbeat stop within 5 s). Each tool runs as an unmodified upstream image in its own container on an operator egress network.
  3. The live worker token is a placeholder (C26): until the API mints a per-audit live token, runners report `not_assessed / live_token_missing`.
  4. Results shown as 'measured' need environment and date. ZAP findings go through the normal findings API (module 07). Never call the ZAP baseline a penetration test.
Options considered: Active ZAP scanning (rejected: needs its own gate and legal review). Per-host cross-org limits (needs a non-tenant table; open). Web paths adapted to the real 5a/5b API (C9).
Evidence (links to docs/spikes/reports): docs/phase37/notes/5a-live-guard.md, 5b-live-runners.md, 5c-web-live.md; docs/live-gate-G5.md; plan C9, C23, C25, C26. Tool outputs in workers/live-runner/fixtures are hand-written, not captured.
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: G5 is NOT MET. Only the guard, the parsers and fake servers may be tested locally; never scan anything real. `live_kill_leases(NULL, ...)` kills every org and is callable by audit_app: only KillSwitchService.setGlobalKill may pass NULL (security-review item before G5). Third-party notice list and SBOM for k6, ZAP, Lighthouse, Playwright, axe.
Open decisions:
  - Confirm hard caps (LIVE_HARD_CAPS, LIVE_KIND_CAPS, LIVE_ABUSE_LIMITS), the 30-day re-verify TTL and the allowed ports.
  - Owner role check on `PUT live-results/audits/:id/target` is not enforced; must be fixed before the merge is trusted.
  - How the audit worker obtains a per-audit live token (C26).
  - Should withdrawing opt-in bulk-kill leases now (today the next heartbeat stops them)?
  - k6 (AGPL-3.0) as an unmodified separate process: lawyer sign-off; counsel approval of G5_ACK_TEXT; abuse-contact process.
  - Retention of the six result tables; pin tool versions and capture real outputs.
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
