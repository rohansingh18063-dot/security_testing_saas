# Customer compliance API: progress (2026-12-07)

- (1) pnpm --filter @audit/shared build: OK.
- (2) api tsc --noEmit: clean.
- (3) api jest compliance + rbac + support-access: 10 suites / 261 tests pass. Full api jest: 171 suites / 2601 tests pass (baseline 170 / 2575; +1 suite, +26 tests: customer-compliance.spec.ts, route-permissions matrix for CustomerComplianceController). One "worker failed to exit gracefully" warning, as before.
- (4) shared vitest: 33 files / 638 tests pass (baseline 634; +4 in compliance-org.test.ts).
- (5) web tsc: clean. Whole web vitest: 50 files / 709 tests pass (baseline 699; +10 in compliance-live.test.tsx). check-no-inline-styles: OK. eslint: 0 errors, 18 pre-existing warnings (one error in my first edit, fixed).
- (6) Migration 0037 added (org_compliance_evidence). Stack DB was already running (audit-postgres-1, port 55432); applied 0037 with db/migrate.ts and ran `pnpm --dir tests/tenant-isolation test`: 20 files / 1068 tests pass. Docker was not started or stopped; synora-* and ports 5432/6379 untouched.

Not run: real-browser pass; next build was not re-run this time.
