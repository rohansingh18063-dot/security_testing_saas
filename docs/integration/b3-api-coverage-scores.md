# b3-api-coverage-scores (workstream B, API)

Files: `apps/api/src/overview/*` (OverviewModule). Migration 0011 and shared files are owned by other B parts.

## app.module
- Import `OverviewModule` from `./overview/overview.module`. `FinishHooksModule` is global, so no other import is needed.

## Finish hook
- `ChecksScoresHook` (order 20) registers itself in `onModuleInit`. The audit finish logic must call `registry.runAll(ctx)` after findings promotion (order 10 runs first).
- Needs migration 0011 applied: `check_results` unique `(audit_id, module_id, check_id)`, `score_summaries` pk `audit_id`; INSERT grants for audit_app. Inserts use `ON CONFLICT ... DO NOTHING` (tables are append-only).

## Shared (must be exported from packages/shared/src/index.ts)
- Values: `MODULE_CHECKS`, `computeScores`, `computeSeverity`, `MODULE_REGISTRY`, `TERMINAL_AUDIT_STATUSES`, `dbFreshness`.
- Types: `ScoreSummary`, `ScoreSummaryDto`, `OverviewResponse`, `CoverageResponse`, `ProjectOverviewDto`, `AuditSummaryDto`, `CheckOutcome`, `Severity`, `Confidence`.
- Name clash to resolve: `PlannedCheck` already exists in `audit-plan.ts` (Doc 07 shape) and contract 4 exports another `PlannedCheck` from checks.ts. This code does not import either name.

## Env vars, npm deps, main.ts, CI, worker
- None.

## Routes (all session-guarded GET, under /v1)
`/overview`, `/audits/:id/coverage`, `/audits/:id/scores`, `/projects/:id/overview`. No clash with existing `audits/:id` or `projects/:id` (different segment counts).

## Assumptions about other parts' tables (workstream A, migration 0010)
- `findings`: `project_id, status, severity, last_seen_audit_id`. `finding_occurrences`: `finding_id, audit_id, audit_finding_id`. `finding_events`: `finding_id, type, created_at` (type `verified`).
- Risk distribution takes confidence from `audit_findings` via the occurrence of `last_seen_audit_id` (findings has no confidence column in the contract).

## Behaviour notes
- Check derivation reuses `deriveFilesCheck`/`gitHistoryCheck` (06) and `deriveDepsChecks` (05) so the Secrets/Dependencies pages and stored checks agree. Planned checks come from `MODULE_CHECKS`; modules not listed get one `<moduleId>_module` check (mandatory).
- Overview `trend[].open` is the number of findings each audit reported (not status-open); `commit` is the first 8 hex chars of the snapshot content hash (uploads have no git commit). Trend and coverage health are org-wide over terminal audits (30 days for health).
- `/audits/:id/scores` is 404 when no summary was stored. `/audits/:id/coverage` returns no modules, 0 coverage and `partial: true` when no check_results exist.
- Score summaries are skipped (not stored) when an audit has zero check_results.
