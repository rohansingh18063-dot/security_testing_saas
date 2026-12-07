# @audit/shared and @audit/detector test run

Commands (each run in the package dir): `pnpm exec tsc --noEmit -p tsconfig.json`, `pnpm test`, `pnpm build`.

## @audit/shared
- typecheck: pass. test: 22 files, 467 tests pass. build (tsup ESM+CJS+d.ts): pass, dist built.
- Fixes: tsconfig.json lib adds "DOM" (tsup dts build failed: TextEncoder not found in src/fingerprint.ts and reports.ts, which are deliberately browser-safe);
  src/audit-state.test.ts AuditDto fixture had a stale plan (missing profile, estimate, dataPolicy, stack, warnings), fixture completed, no assertion weakened.
- Open item 1: checks.ts generic check for modules without MODULE_CHECKS is now MANDATORY (matches apps/api genericCheckFor); test and comment updated.
- Open item 2: ReportManifest.checksNotAssessed (always present, sorted, in hash, HTML sub-list "Checks not assessed" with 'None' when empty, JSON, CSV rows 'check_not_assessed'). BuildReportInput.checksNotAssessed is optional (defaults to []), so existing callers still compile. New test added.
- Still to do by the API owner: apps/api reports/report-gather.ts should pass checksNotAssessed from check results (not_assessed outcomes).

## @audit/detector
- typecheck pass, 27 tests pass (2 files), build pass.
