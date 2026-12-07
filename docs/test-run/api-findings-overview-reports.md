# api: findings, overview, audit-compare, reports (test run)

Commands
- `pnpm --filter @audit/api exec tsc --noEmit` (in apps/api): 0 errors in src/findings, src/overview, src/audit-compare, src/reports (errors remain in other owners' dirs: audits, ingest, db, org-settings).
- `pnpm exec jest src/findings src/overview src/audit-compare src/reports` (apps/api): 8 suites, 71 tests, all passing after fixes (first run: 6 failed, all in src/reports).

Fixes
- reports/report-gather.ts + reports.service.ts: new query `FROM check_results WHERE audit_id=$1 AND outcome IN ('not_assessed','error')` fills ReportManifest.checksNotAssessed (moduleId, checkId, name from plannedChecksFor, reasonCode, scrubbed reason; no evidence read). Columns checked against 0011.
- reports.service.spec.ts: fixture plan was `{modules: []}`, real AuditPlan needs willRun/willNotRun (test mistake, fixed); added 2 specs for checksNotAssessed.
- report-link.service.spec.ts: `svc(undefined)` hit the default parameter and used a valid secret, so the "no secret" test could not throw (test mistake, fixed).
- findings/promotion.service.spec.ts: 2 new specs: two versions of one package get distinct stable fingerprints and SQL ORDER BY puts installed_version before line and id; hook retry is idempotent (no creates, same fingerprints, ON CONFLICT on insert/occurrences).
- overview check-results.service genericCheckFor left mandatory (matches shared).

Not verified: SQL was checked against migrations 0007-0012 by column names only; no real Postgres run of these queries.
