# a2-db-findings: migration 0010 (findings engine)

File: `apps/api/db/migrations/0010_findings_engine.sql`. No hub files touched.

## Integrators must do
- Shared re-exports: none. Nest modules: none. Env vars: none. npm dependencies: none.
- Migration order: runs after 0009 and before 0011-0014; it needs only tables from 0002-0009 and `set_updated_at()` (0002), `audit_child_check_parent` is not used.
- Isolation tests (rule in db/README): seed `findings`, `finding_occurrences`, `finding_events` in two orgs; assert org A cannot see/insert/update org B rows and sees nothing without context.

## Contract notes for the hook and API owners
- Extra column `findings.confidence` (NOT NULL, same values as audit_findings) is required on insert.
- Insert always as `status='open'`, `reopen_count=0`. Reopening is a separate `UPDATE ... SET status='reopened'`, not an `ON CONFLICT DO UPDATE` that sets status (the insert trigger fires first with the proposed row).
- `reopen_count` is owned by the trigger (+1 entering `reopened`). Do not rely on setting it.
- Evidence events must be inserted in the SAME transaction BEFORE the status UPDATE, with default `created_at` (guard matches `created_at = now()`):
  - accepted_risk: type `accept_risk` (or `accepted_risk`), non-blank justification.
  - false_positive: type `false_positive`, non-blank justification.
  - verified_resolved: type `verified`, payload `{ auditId, scanner, scannerVersion }` (auditId and scanner non-empty).
- `verified_resolved` as a manual action must be rejected in the API; the DB only checks evidence exists.
- Allowed transitions: see db/README "Findings engine guards". Notably open -> reopened is illegal; reopen from open is meaningless. Violations raise SQLSTATE 23514, cross-tenant parents 23503.
- `audit_app` column-level UPDATE only on: title, description, severity, severity_basis, confidence, status, last_seen_audit_id, last_detected_at, reopen_count, standards, cwe, package_ecosystem, package_name, installed_version, fixed_version, file_path, line, accepted_until, updated_at. Adding more updatable columns needs a new migration.
- `finding_occurrences` unique `(finding_id, audit_id)`: use `ON CONFLICT DO NOTHING`; `audit_finding_id` must belong to the same audit.
- `last_seen_audit_id` / `first_seen_audit_id` must reference audits of the same project.
- Unverified: the same-transaction check relies on `now()` being transaction start time (standard Postgres behaviour); not run.
