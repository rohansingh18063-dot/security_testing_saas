# D-2026-37: Remediation: fix templates, patches, approval and verification (Phase 4b, 4d)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-37
Date: 2026-12-02
Decision:
  1. Patches come from deterministic fix templates (rules/fix-templates/*.json: DATA with a closed set of edit operations, unknown fields rejected) and optionally AI-assisted drafts (origin recorded). One live patch per finding. Tables in migration 0024 hold patches, approvals and events.
  2. A patch is applied only after an explicit approval of its exact diff (`{diffSha256, reason, dependencyAck, extraPathAck}`). The approve trigger accepts roles owner or admin; live roles are only owner and member until 0031, so only owners can approve. The proposer may approve their own patch (small orgs).
  3. Verification runs on a patched COPY (snapshot plus diff) via the `remediation-verify` queue (audit-worker), never on the user's repo. Tests inside verification reach customer code only through the gated Mode B run (D-2026-36). Verification never changes a finding's status; only a real re-audit does. No 'verified' without evidence.
  4. Worker scope for `internal/remediation/*` is `remediation`. MODE_B_GATE binds to SandboxGateService.isAllowed (fails closed); VERIFY_FIX_QUEUE answers 503 until bound.
  5. The Fix Center web pages are held until a web adapter maps the real API (plan C8).
Options considered: Verify jobs on `sandbox-run` vs a separate queue (separate). Branch names owned by 4c. Evidence kind constants renamed VERIFICATION_EVIDENCE_KINDS to avoid a clash with compliance (C1).
Evidence (links to docs/spikes/reports): docs/phase37/notes/4b-patches.md, 4d-web-fix-center.md; plan C1, C4, C7, C8, C21; rules/fix-templates/README.md.
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: Merge 0031 before enabling remediation so `admin` exists. Template rule ids are best guesses until matched against real rules (template not offered otherwise). Dependency bump handles npm only. Update docs/08 section 5 and docs/10 5.8.
Open decisions:
  - Separation of duties: may the proposer approve their own patch?
  - Should an `admin` role be added (live has owner|member)? Today only owners can approve or verify.
  - May the re-scan-only verify run without the Mode B gate? Current stance: stay strict.
  - Template rule ids marked TODO(verify); snapshot path assumptions.
  - Other ecosystems than npm for dependency bumps.
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
