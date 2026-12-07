# Integration log: shared (packages/shared)

## Changed
- `src/index.ts`: added `export *` for severity, fingerprint, standards, finding-lifecycle, findings-engine-api, checks, scores, overview-api, security-modules-api, compare-api, reports, settings-api, mfa-api. Every non-test file in src is now re-exported.
- `src/modules.ts`: `IMPLEMENTED_MODULES` = `['06','05','01','13']`. Runner files (`runners/appsec.ts`, `runners/infra.ts`), the API `security-modules` controller and the web pages exist on disk.
- Duplicate exports resolved (each would break `export *`):
  - `PlannedCheck`: `checks.ts` interface renamed to `ModulePlannedCheck` (the old alias line removed). `audit-plan.ts` keeps `PlannedCheck`. No importers outside shared used the checks.ts one.
  - `DbFreshnessLevel`: `deps-api.ts` now imports the type from `deps.ts` instead of redeclaring it (identical union).
  - `sha256Hex`: `reports.ts` version renamed `reportSha256Hex` (browser-safe copy); `fingerprint.ts` keeps `sha256Hex`. `reports.test.ts` updated.
- Tests updated for the new implemented list: `src/plan.test.ts`, `apps/api/src/audits/audits.service.spec.ts`.
- All names imported from `@audit/shared` across apps/workers/packages/tools/tests were compared with exports (textual check): no mismatches.

## Open
- `workers/audit-worker/src/runners/index.ts` did not yet contain `appsecRunner`/`infraRunner` registrations when checked. Until the worker integrator registers them, modules 01 and 13 would be queued as pending but have no runner. Verify before release.
- Checks were textual only (no tsc run, per rules): confirm with `pnpm -r typecheck`.
- `workers/audit-worker/src/jobs/audit-run.test.ts` uses explicit module lists; not affected.
