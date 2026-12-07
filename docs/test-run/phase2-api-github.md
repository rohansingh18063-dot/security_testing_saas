# Phase 2 test: apps/api github, architecture, api-inventory, queue, worker-auth

## Commands and results
- `npx tsc --noEmit` (apps/api): 0 errors at the end. First run had 4 errors in my dirs (below) plus 2 in suppressions/baseline.service.spec.ts (t2; gone on the final run).
- `npx jest src/github src/architecture src/api-inventory src/queue src/worker-auth`: first run 194/196 passed (2 failed); final run 13 suites, 196/196 passed.
- SQL vs real DB (migrations 0016-0020 applied on audit-postgres-1): all 46 SQL strings in my dirs were PREPAREd as `audit_app` (parse and column check, rolled back): 41 passed directly; the 5 dynamic multi-row INSERTs (architecture_nodes/edges, api_endpoints, db_entities, db_relations) were checked with the exact column list and cast tuple: all OK. Grants match use (phase 2 tables are SELECT/INSERT only, code never UPDATEs or DELETEs them; github_installations full DML; webhook functions granted). Index github_installations_installation_id_uq (0020) exists.
- Boot without GitHub env: compiled build (temp outDir, removed) started with .env and no GITHUB_* vars; GET /v1/health 200; GET /v1/github/installations and POST /v1/webhooks/github answer 503 `github_not_configured`. Process stopped (timeout), port 4000 free.

## Fixes
- github/github.service.ts: missing `import type { InstallationRow }` (TS2304); `insertInstallation` permissions param typed `unknown` made audit metadata fail typing, now `{contents,metadata,pull_requests: string}` (TS2322).
- github/github-app.client.ts: `getInstallation` threw synchronously on a bad id; made it `async` so it rejects (real defect, spec expected a rejection).
- queue/queue.service.spec.ts: regex built in a template literal used `\d` (became `d`), now `\\d`. Test was wrong, assertion intent unchanged.
- architecture/architecture-internal.service.spec.ts: typed `calls()` helper and `[0]!` for noUncheckedIndexedAccess (types only).

## Remaining / notes for the owner
- No contract changes. Nothing outside my dirs edited.
- Not exercised here: real HTTP flows with a live GitHub App (needs credentials), DB-backed inserts (statements only prepared, not executed with data).
