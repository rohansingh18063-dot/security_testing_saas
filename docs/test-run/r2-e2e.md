# r2-e2e: end-to-end smoke test of the real stack

Script: `scripts/e2e-smoke.mjs` (Node 24 fetch, own stored-ZIP writer, no deps). Logs: `.cache/logs/e2e-run3.log` (final run), api/web/worker logs in `.cache/logs/`.

## Setup
- Docker services up (audit-postgres-1 55432, audit-redis-1 56379, audit-s3-rustfs 59000), migrations 0001-0015 applied (15 rows).
- `pnpm --filter @audit/api build` (OK), web already built (`next start -p 3000`), API `node dist/main.js`, ingest-worker and audit-worker via `tsx src/main.ts`, `.env` loaded.
- GET /v1/health -> `{"status":"ok"}`.

## Findings of the run
1. First run: both good uploads ended `error` (no detail in the API). Root cause: workers started with cwd = their package dir, so the relative `.env.example` values (`./.cache/clamav-db`, `./.cache/ingest`, ...) became bad docker bind-mount sources. Fix: start workers with absolute paths. No code edit; recorded in CONTRACT-CHANGES.md. Recommend resolving these paths against the repo root in worker config. Also the API only exposes `status: error` with null detail, which made this hard to see.
2. Ingest takes about 70 s per upload (ClamAV loads its DB on every scan); expected, not a defect.
3. Script bugs of mine fixed during the run: detection response shape is `{detection, snapshotId}`; audit-compare needs `?base=&head=` (the final script uses them but that last edit was NOT re-run, see below).

## Final run (run3): 84 checks, 83 pass, 1 fail
The 1 fail was my own call to `/v1/audit-compare` without `base`/`head` (API correctly answered 400). Script now passes both params; that single check was not re-run.

| Step | Status |
|---|---|
| health, signup, login, logout, /me 401 after logout, wrong password rejected (403) | works |
| wrong / missing CSRF token -> 403 | works |
| create project, foreign-org project/upload/audit/findings/sbom/finding -> 404 | works |
| hostile ZIP (`../evil`) -> upload `rejected`, code `path_traversal` (validator container) | works |
| not-a-zip -> 400 `not_a_zip` synchronously (verified manually; check added to script, not re-run) | works |
| express + flask ZIP upload -> `accepted` (validator + ClamAV + snapshot + signed callback) | works |
| detect job stored stack (languages, docker infra evidence) | works |
| plan + create standard audit; SSE /events (200, text/event-stream, 11 data events); both audits finish `completed_partial` 13/13 | works |
| modules 01 (appsec), 05 (deps), 06 (secrets), 13 (infra) `completed`; 02,03,04,09,10,11,12,19,20... `not_assessed` ("Not built yet - planned for Phase 2/3") | works, as designed |
| secrets page: 3 findings on express (AWS key, GitHub token, JWT secret class) | works |
| dependencies/appsec/infrastructure pages, audit dependencies, scores, coverage, overview, project overview | work (200) |
| SBOM download is CycloneDX 1.6 | works |
| findings list: 44 findings (CVEs, Semgrep rules incl. sql-injection, command-injection, eval, flask SSTI, pickle, secret key; Trivy AVD-DS; stripe-access-token for flask) | works |
| lifecycle action without justification -> 400; with justification -> 200 | works |
| findings export.csv | works |
| reports html/json/csv: create, signed link, download via link (200); HTML has no `<script>`; link without cookie -> 401; tampered token rejected; foreign user with link -> 404 | works |
| audit log lists report.created, audit_log.exported, source.deletion_requested, source.deleted | works |
| internal endpoints (run-spec, finish, findings, ingest/result, detect/result, deletions spec/result) without token and with a user session -> 401 | works |
| delete-source: wrong name -> 400; typed project name -> 202 queued; deletion worker ran (`source.deleted` in audit log) | works |
| ZERO fake secret strings (7 fixture secrets) in 165 API responses, SBOM, CSV export and the three report downloads | works |

## Not covered / for the owner
- `/v1/audit-compare` with valid params: not exercised.
- After delete-source the project still shows `latestUpload` (status accepted) and `snapshot: null`; whether the upload row should also show as deleted is a product question, not changed.
- Expected vs planted-issue accuracy was not scored here (accuracy scripts belong to another step); only presence of the main planted classes was eyeballed from rule ids.
- Web pages were only checked for being served (`/login` 200), not clicked through.

## Processes
Stopped: API, web, ingest-worker, audit-worker (those I started). Docker services left running.
