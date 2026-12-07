# Phase 2 test: api core (t2)

Commands (apps/api): `npx tsc --noEmit -p tsconfig.json`; `npx jest --silent` (full suite).

## Results
- First tsc: errors in my dirs: src/suppressions/baseline.service.spec.ts (act mock typed with zero args; tuple index errors). Others were t1 files (architecture spec, github.service.ts) and were fixed by t1 in parallel.
- Final tsc --noEmit: clean (0 errors).
- First full jest: 71 suites, 782 pass, 6 fail (5 suites). Mine: baseline.service.spec (4 tests), audits.service.spec (1). Queue/github-app/architecture failures were t1's and passed on the final run.
- Final full jest: 71 of 71 suites, 806 of 806 tests pass (Phase 1 baseline 113+208+71+140 intact).

## Fixes (tests were wrong, no assertion weakened)
- suppressions/baseline.service.spec.ts: `act` mock typed `jest.fn<Promise<unknown>, unknown[]>`; actImpl in the skip test used the first argument as the finding id but FindingsService.act is (user, id, ...), now `(_user, id)`; the query mock matched `count(*)` but the service uses `count(DISTINCT f.id)`, so total was 0 and cap tests failed.
- audits/audits.service.spec.ts: expected list of implemented modules updated to the new IMPLEMENTED_MODULES (06,05,01,13,09,10,03,04); the assertion still requires every other module to be terminal.
No contract changes.

## Verified by reading
- apply-suppressions hook: order 15 (promotion 10, checks-scores 20, retention-zero 30), registers itself in its constructor, provided by SuppressionsModule, which is imported last in AppModule after FinishHooksModule/FindingsEngineModule.
- ZIP ingest: IngestService.applyAccepted calls manifests.record(client, {orgId, snapshotId, files}) inside the tenant transaction, after the last_snapshot_id UPDATE and before slimManifest strips files; only when files exist.
- Secrets history: shared deriveGitHistoryCheck; security.mapper gitHistoryCheck passes/fails only when the audited snapshot has history_object_key AND the worker summary says assessed; otherwise not_assessed (no_git_history_in_upload); used by security.service and check-results.service.

## Open (not run here)
- Not exercised against a real DB: migrations 0016-0020, lateral JOIN in security.service.ts, RLS paths (needs the tenant-isolation run).
- Plan step 14 (deletion/retention of history bundle and manifest objects) and 14b (projects.mappers DTO fields) still not done: privacy-critical open item.
