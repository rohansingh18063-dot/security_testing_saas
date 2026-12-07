# Phase 3-7 whole-repo verification (f1)

Run from c:\saas_TESTING after the phase37 merge. Docker Desktop was NOT running at the start; I started it (audit-postgres-1, audit-redis-1, audit-s3-rustfs, audit-clamd came up healthy on their volumes; synora-* untouched). `pnpm run migrate`: "database is up to date" (0001-0034).

## Commands and results
| Command | Result |
|---|---|
| `pnpm -r build` | first run FAILED (apps/api TS1117 duplicate `exports` in audits.module.ts), fixed, rerun exit 0 (incl. Next build; webpack "casing differs" warnings come from c:/C: path casing, harmless) |
| `pnpm -r typecheck` | exit 0, 12 projects (sandbox-runner now clean) |
| `pnpm -r --if-present lint` | exit 0, 0 errors, 16 warnings in apps/web (baseline 9: 6 more react-hooks/exhaustive-deps "list" memo warnings, 1 more unused eslint-disable). Note: `pnpm -r lint --if-present` (flag after script name) is passed to eslint and errors; use `--if-present` before `lint`. |
| `pnpm -r --if-present test` | first run: 2 fails (web 3 tests, api 1 test), both fixed, see below; final per-package counts below |
| tests/tenant-isolation (Postgres 55432) | 19 files, 1050 passed, 0 failed |
| tests/ingestion-corpus | 2 files, 56 passed |
| `node scripts/validate-fixtures.mjs` | first FAILED (injection-corpus has no ground-truth.json), fixed, now 6 fixtures valid |
| `node scripts/check-no-mock-data.mjs` | first FAILED (apps/api/src/llm/testing/provider-conformance.ts imports ./fixtures), fixed, now OK |
| `node scripts/check-no-inline-styles.mjs` | OK |

## Per package, final (passing / failing / skipped) vs baseline
| Package | Now | Baseline | Verdict |
|---|---|---|---|
| shared | 634 / 0 / 0 | 633 | ok (+1) |
| detector | 27 / 0 / 0 | 27 | ok |
| api (jest) | 2421 / 0 / 0 (166 suites; 2420 + 1 fixed re-run alone) | 806 (71 suites) | ok, no regression |
| web | 623 / 0 / 0 (43 files; stable on 2 runs) | 333 | ok |
| audit-worker | 878 / 0 / 4 skipped (50 files) | 430 (+4 skipped) | ok |
| scanners | 133 / 0 / 0 | 133 | ok |
| accuracy-harness | 51 / 0 / 0 | 51 | ok |
| ingest-worker | 17 / 0 / 0 | 10 | ok |
| ingest-sandbox | 154 / 0 / 0 | 154 | ok |
| live-runner (new) | 27 / 0 / 0 | n/a | |
| sandbox-runner (new) | 59 / 0 / 0 | n/a | |
| ai-metrics (new) | 9 / 0 / 0 | n/a | |
| tenant-isolation | 1050 / 0 / 0 (19 files) | 955 (17 files) | ok |
| ingestion-corpus | 56 / 0 / 0 | 56 | ok |
| e2e-smoke 85/85, e2e-smoke-phase2 201/201 | NOT RUN (need API + worker + fake GitHub up; outside this part's command list) | | unverified |

No regression against any baseline.

## Fixes (all minimal)
1. apps/api/src/audits/audits.module.ts: duplicate `exports: [AuditsService]` property (TS1117, broke `nest build`). Removed one.
2. apps/api/src/audits/audits.service.spec.ts: test "create records not-implemented modules" hard-coded the Phase 2 implemented list and used the 'standard' profile, which now contains only implemented modules. Test now uses `IMPLEMENTED_MODULES` from @audit/shared and the 'deep' profile (15 and 16 are still unimplemented), so the assertion still proves not-implemented modules are never inserted 'pending'. Test strengthened, not weakened.
3. apps/web/vitest.config.ts: `pool: 'threads'`. With the default forks pool, a full parallel run reproducibly (2 of 2 runs) failed 3 SSR tests with "Invalid hook call / Cannot read properties of null (reading 'useState')" (enterprise-components RoleEditor, advisory HypothesisList review controls, remediation DiffViewer). Each file passes alone, the whole suite passes with `--no-file-parallelism` and with threads (623/623). Looks like a second copy of React loaded per worker; root cause not isolated. Owner may want to investigate (possibly Windows path casing c:/C:).
4. scripts/check-no-mock-data.mjs: added `testing` to skipped dirs (spec-only helper folders such as apps/api/src/llm/testing; verified no non-spec file imports from any `/testing/` path).
5. scripts/validate-fixtures.mjs: skip `fixtures/injection-corpus` (hostile-text corpus with its own manifest.json, not a sample app; it is validated by apps/api src/ai/injection-corpus.spec.ts).

No contract changes (no exported names, endpoints, DTOs, SQL or env names touched).

## Remaining / for the owner
- e2e-smoke and e2e-smoke-phase2 not re-run; phase37-e2e.md reports no phase 3-7 e2e script exists yet.
- jest prints "A worker process has failed to exit gracefully" for apps/api (open handle in some spec; tests pass). Run with --detectOpenHandles to find it.
- apps/web lint: 16 warnings (hook-deps and unused eslint-disable directives), no errors.
- Docker Desktop was off when I started; it is running now (I started it). Nothing else changed outside the files above.
