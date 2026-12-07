# Integration: b2-db-coverage (migration 0011)

Files: `apps/api/db/migrations/0011_check_results_scores.sql`, surgical edits in `apps/api/db/README.md`.

## What integrators must do
- Shared re-exports: none.
- Nest modules: none (the API owner `api-coverage-scores` ships its own module).
- Env vars: none.
- npm dependencies: none.
- Worker registrations: none.
- Web links: none.
- IMPLEMENTED_MODULES: no change.
- main.ts: no change.
- CI: the migration runner must apply 0011 after 0010 (A, findings engine) and 0009. 0011 depends only on 0007 (`audits`, `audit_child_check_parent()`), not on 0010, so order against 0010 does not matter functionally.
- Tenant-isolation tests (tests/tenant-isolation): add `check_results` and `score_summaries` to the per-table seed list (two orgs, cross-org read/insert, no-context read returns zero rows).

## Schema facts the API code relies on
- `check_results`: `(id, org_id, audit_id, module_id, check_id, outcome, reason_code, reason, mandatory, created_at)`; `outcome` CHECK = passed | failed | not_assessed | not_applicable | error; unique `(audit_id, module_id, check_id)`. `audit_app`: SELECT, INSERT only. Use `INSERT ... ON CONFLICT DO NOTHING` for idempotent hook reruns.
- `score_summaries`: `(audit_id PK, org_id, formula_version, summary jsonb, partial, readiness, created_at)`; `readiness` CHECK = not_ready | conditionally_ready | ready_assessed_scope. SELECT, INSERT only (no UPDATE, so a rerun must `ON CONFLICT DO NOTHING`, never overwrite).
- Both tables cascade from `audits`; an INSERT with an audit of another org fails with SQLSTATE 23503 via the parent trigger.
- `check_results.mandatory` has a default of false; the hook should always set it explicitly.
