# D-2026-40: Advisory modules and readiness policy (Phase 6a, 6c)

Status: Proposed - owner to confirm

```
Decision ID: D-2026-40
Date: 2026-12-02
Decision:
  1. Advisory modules (business logic, backups, privacy, and similar) collect HUMAN evidence and hypotheses. Evidence is append-only (supply new, withdraw old). An advisory module never reports 'passed' without evidence; a confirmed hypothesis stays `not_assessed` with reason `human_confirmed_follow_up_needed` and does not touch findings. Migration 0029.
  2. Module 21 (readiness) derives a verdict from CHECK outcomes only, never from AI output. The verdict is never 'ready' while any mandatory check failed or is unassessed. The built-in policy is a floor; org policies may add checks, not remove mandatory ones. Hook order 10, 19, 20, 25, 30, 40, 50 as built.
  3. The web shows the worse of the server verdict and its own derivation; unknown values and the literal 'ready' from a non-server source are ignored.
  4. Pages are held until the web adapter maps the real routes (`readiness?auditId`, `readiness/policy`, `advisory/overview`, `advisory/evidence`) (C10).
Options considered: Editable evidence (6c guess) vs append-only (chosen). Backups verified as mandatory for paid plans (open). Verdict using open finding severities (not in v1).
Evidence (links to docs/spikes/reports): docs/phase37/notes/6a-advisory-modules.md, 6c-web-advisory.md; plan C10, C19, C20. Regex vocabularies (backup tools, analytics packages, PII field names) are unverified.
Decided by: not yet (owner to confirm; builder proposal written during the Phase 3-7 merge)
Consequences / docs to update: Privacy wording must never claim GDPR/CCPA or any law compliance (LEGAL_REVIEW_WORDING). Check that reports and coverage code tolerate `MODULE_CHECKS['21'] = []`. Update docs/03 modules 12, 17, 18, 21.
Open decisions:
  - Should backups verified (module 17 restore test) block paid plans?
  - Org policy creation is open to owner and member: owner-only?
  - File evidence upload endpoint and virus-scan path are not built.
  - Does `audit_modules.result_summary.truncated` reach hook 19 unchanged?
  - Should other mandatory checks (02, 11, 19, 20, 12) be named in the built-in policy?
Review date: at the next gate review, and before any flag in this area is turned on in a real environment
```
