# F2 whole-repo verification

Run from c:\saas_TESTING, no fixes needed, no files changed other than this report.

| Command | Result |
|---|---|
| pnpm install --frozen-lockfile --offline | pass, "Lockfile is up to date", nothing changed |
| pnpm -r --if-present build | pass (exit 0, incl. Next build of apps/web) |
| pnpm -r --if-present typecheck | pass (exit 0) |
| pnpm -r --if-present lint | pass, 0 errors, 9 warnings in apps/web (react-hooks/exhaustive-deps x8, one unused eslint-disable) |
| pnpm -r --if-present test | pass, 10 of 10 workspace projects, 0 failing |
| tests/tenant-isolation (audit Postgres 55432) | pass, 17 files, 955 tests |
| tests/ingestion-corpus | pass, 2 files, 56 tests |
| node scripts/validate-fixtures.mjs | pass, 6 fixtures valid |
| node scripts/check-no-mock-data.mjs | OK |
| node scripts/check-no-inline-styles.mjs | OK |

## Tests per package
- packages/shared: 633 passed (32 files)
- packages/detector: 27 passed
- workers/ingest-sandbox: 154 passed
- workers/ingest-worker: 10 passed
- workers/scanners: 133 passed
- workers/audit-worker: 427 passed, 4 skipped (27 files)
- apps/web: 333 passed (30 files)
- apps/api (jest): 806 passed
- tools/accuracy-harness: 51 passed
- Total workspace: 2574 passed, 0 failed, 4 skipped. Plus 955 + 56 outside the workspace.

## Notes
- Tenant isolation used the .env.example dev URLs on 55432 only.
- Remaining: the 9 web lint warnings (not errors). Nothing needs the owner.
