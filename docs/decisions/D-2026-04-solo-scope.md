# D-2026-04: Solo-developer scope for Phase 1

Status: Proposed - owner to confirm

```
Decision ID: D-2026-04
Date: 2026-11-30
Decision: Phase 1 is scoped for one developer working with Claude (Doc 14 section 2).
  Keep: auth (Argon2id, sessions), RLS tenant isolation with a CI test matrix from day one,
    ZIP upload with ingestion hardening, JS/TS and Python detection, the orchestrator, modules
    06 Secrets and 05 Dependencies with SBOM, the findings engine, the coverage model (five
    outcome states), scores, UI screens built one slice per sprint, HTML and JSON reports,
    audit logging, retention and "delete source now".
  Simplify: one org per user with roles owner and member only; module 01 AppSec uses Semgrep
    plus about 15-20 own JS/TS rules; MFA (TOTP) late, in Sprint 12 or the first week of Phase 2.
  Keep last and cut first if behind: module 13 Infra/Docker/IaC. CSV reports only if time allows.
  Not in Phase 1: GitHub integration, AI, Mode B, live scans, PDF reports, billing, SSO.
  Never cut: tenant isolation, ingestion hardening, the five-state coverage model, and the
    tests that prove them. If behind, move the date instead.
Options considered:
  - Full Doc 12 Phase 1 scope (custom RBAC, full rule library, all modules; not realistic solo).
  - Cutting tenant isolation or coverage tests to hold the date (rejected: cannot be retrofitted).
Evidence (links to docs/spikes/reports):
  - docs/14-phase1-solo-build-plan.md sections 2, 4 and 6
  - docs/12 (Phase 1 definition and acceptance)
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Estimated 13 two-week sprints plus a 2-week buffer; re-check the estimate after Sprint 0.
  - Custom roles and richer RBAC move to a later phase; schema should not block adding them.
  - Doc 12 acceptance items for cut features must be marked deferred, not passed.
Review date: 2026-12-21 (after Sprint 0), then at each sprint review
```
