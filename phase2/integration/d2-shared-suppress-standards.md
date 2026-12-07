# d2-shared-suppress-standards (workstream D, shared package)

Files (copy as-is to the same path without the `phase2/` prefix), all in `packages/shared/src/`:
`suppressions-api.ts`, `standards-views.ts`, `snapshot-diff.ts`, `incremental.ts` plus `*.test.ts` for each.
No new npm dependency (only `zod`, already a dependency). No env vars, queues, scopes, menu links, CI jobs, main.ts or route-order changes come from this part.

## Shared barrel (`packages/shared/src/index.ts`) additions
```ts
export * from './suppressions-api.js';
export * from './standards-views.js';
export * from './snapshot-diff.js';
export * from './incremental.js';
```
Name check against the live barrel (no clashes found): live `standards.ts` exports `OWASP_LABELS`, `parseCweNumber`, `standardsForCwe`; the new files export different names.
`standards-views.ts` IMPORTS `parseCweNumber` and `standardsForCwe` from `./standards.js` (OWASP 2021 CWE map is reused, not copied). If the test run renames those, update the import.

## Exports (for the API / worker / web owners)
- suppressions-api: `SuppressionDto`, `SuppressionCreateRequestSchema` (discriminated on `scope`; body ALSO carries `projectId` because suppressions are per project, migration 0019 `project_id`), `SuppressionListQuerySchema`, `BaselineRequestSchema`, `PathGlobSchema`, `pathGlobProblem(glob)`, `matchPathGlob(glob, path)`, `suppressionStatus(expiresAt, now)`, `suppressionExpiryProblem(scope, expiresAt, now)` (API must call it: needs the clock; rule_in_path max 365 days = `RULE_IN_PATH_MAX_DAYS`, a product default), `suppressionMatches(suppression, {fingerprint, ruleId, filePath}, now)` (use in the `apply-suppressions` hook).
- standards-views: `STANDARDS`, `STANDARD_KEYS` (`owasp_top10_2021`, `owasp_api_top10_2023`), `STANDARD_COVERAGE`, `standardsView(key, assessedModules, findings)`, `categoriesForCwe`, `StandardsQuerySchema`, `StandardsViewResponse`, `STANDARDS_DISCLAIMER`.
- snapshot-diff: `SnapshotFileEntry`, `diffSnapshots(base, head)`, `toSnapshotDiffResponse`, `SnapshotDiffResponse` (`status: 'ok' | 'no_manifest'`), `SnapshotDiffQuerySchema`, `SNAPSHOT_DIFF_NO_MANIFEST_MESSAGE`, `snapshotDiffSummary`.
- incremental: `INCREMENTAL_MODULES` (`{ '01': true }`), `supportsIncremental(id)`, `decideScanMode(...)`, `mergeIncrementalFindings(previous, fresh, changedOrRemovedPaths)` (for worker d5 and its equivalence spec).

## Rules the consumers must follow
- `standardsView` `assessedModules` = module ids that were actually assessed in the audit(s) shown (ran and gave a real outcome). Never pass skipped, failed or `not_assessed` modules. API d3 should derive it from `audit_check_results`/module outcomes of the latest terminal audit per project.
- `STANDARD_COVERAGE` is the only place that decides "assessed". Today: 01 -> A01,A02,A03,A07,A08,A10,API7; 05 -> A06; 06 -> A07; 13 -> A05,API8; 03 -> API9. Modules 09, 10, 04 cover none. Add a module there only when it truly has checks for the category. Web must show the `disclaimer` on `/security/standards` and must not render a count of 0 in a `not_assessed` category as green/OK; show the `reason` text.
- The API 2023 CWE mapping is a small conservative set with no official OWASP source (comment in file): have a security specialist review before extending.
- `matchPathGlob` is the only matcher allowed for suppression path globs (no regex, no minimatch). Stored globs must pass `pathGlobProblem` (migration 0019 CHECK is a looser subset, the API enforces the full grammar).
- `suppressionStatus` is computed at read time; unparseable dates read as expired.
- Diff: `no_manifest` is not "no changes". Duplicate paths resolve deterministically (greatest sha256 wins). Renames show as removed + added.
- Incremental: any module not listed true always runs fully. `mergeIncrementalFindings` drops previous findings that lack a file path.

## IMPLEMENTED_MODULES / MODULE_CHECKS
No change from this part.

## Live files read and relied on
`packages/shared/src/standards.ts` (parseCweNumber, standardsForCwe, OWASP_LABELS), `index.ts`, `checks.ts`, `modules.ts` (module ids/names), `findings-engine-api.ts` and `coverage.test.ts` (style), `phase2/integration/d1-db-suppressions-manifests.md` (fingerprint 64 hex, reason 10..2000, glob max 200, expiry rules).
