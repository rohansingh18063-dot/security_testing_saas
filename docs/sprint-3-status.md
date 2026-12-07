# Sprint 3 status

Date: 2026-11-30. Scope: docs/14-phase1-solo-build-plan.md, Sprint 3 (weeks 7-8).

**Honest summary: Sprint 3 code, SQL and tests are written. Nothing has been run.** No install, no build, no typecheck, no migration, no test, no container. Every "built" below means "files exist", not "works". The owner asked for build only. Many parts were written in parallel by different agents against shared contracts, so expect interface mismatches on the first run.

Sprint 3 row of docs/14: "Stack detector (JS/TS, Python), audit state machine, queue, retry for infra errors only, cancel, timeouts, SSE progress, plan preview ('will run / will NOT run, and why')."
Done when: "New-audit wizard (5 steps) and progress screen run against real jobs."

Honesty rule: no audit module has a scanner yet (secrets Sprint 4, dependencies 5, appsec 8, infra 9). IMPLEMENTED_MODULES was empty at the end of Sprint 3 and now contains '06' (Secrets, Sprint 4; see docs/sprint-4-status.md). At the end of Sprint 3, with the list empty, every selected module is recorded 'not_assessed / module_not_implemented' ("Not built yet - planned for Phase N"). The only real work in an audit is stack detection. Every audit ends 'completed_partial'. See D-2026-12.

Paths are relative to c:\saas_TESTING. Where a file is owned by another part and was not checked by the author of this document, the path is the planned one from the shared contracts; confirm it exists.

## Done-when item A: the 5-step new-audit wizard runs against real jobs

| # | Check | Built (files) | Verified by running? |
|---|---|---|---|
| A1 | Wizard routes exist: /audits/new (source), /audits/new/modules, /audits/new/plan, /audits/new/permissions, /audits/new/confirm | apps/web/src/app/audits/new (page and the four sub-routes) | No |
| A2 | Wizard calls planAudit, createAudit, getDetection against the API (no mock data) | apps/web/src/lib/audit-plan-api.ts | No |
| A3 | Plan preview lists "will run" and "will NOT run, and why", with howToEnable and planned phase, and shows the data policy and a to-be-calibrated estimate | packages/shared/src/plan.ts, modules.ts, audit-plan.ts; plan step in apps/web/src/app/audits/new/plan | No |
| A4 | Plan is computed on the server from registry + detection + tenant policy; create recomputes it and ignores any client plan | apps/api/src/audits (audits.service.ts, audits.controller.ts); POST /v1/audits/plan and POST /v1/audits | No |
| A5 | Unimplemented modules are 'not_assessed / module_not_implemented', never passed | packages/shared/src/plan.ts, outcome.ts (new reason codes); audit_modules rows written at creation | No |
| A6 | Stack card shows languages, frameworks, package managers, infra, monorepo, evidence chips and an explicit "Not detected / not supported" block | apps/web/src/components/audit/StackCard.tsx | No |
| A7 | Tenant policy table (org_policies) with a default row created at signup | apps/api/db/migrations/0007_audits.sql (auth_create_account replaced) | No |

## Done-when item B: the progress screen runs against real jobs

| # | Check | Built (files) | Verified by running? |
|---|---|---|---|
| B1 | Stack detector for JS/TS and Python (others reported as unsupported with "Language not supported yet") | packages/detector/src, package.json; packages/shared/src/detection.ts | No |
| B2 | Detect job is enqueued after a snapshot is accepted (after commit; failure only logged) and the result is stored idempotently in snapshot_detections and projects.detected_stack | apps/api/src/ingest/ingest.service.ts, apps/api/src/queue/queue.service.ts (enqueueDetect); internal endpoint POST /v1/internal/detect/result | No |
| B3 | Audit state machine and module state machine, in TypeScript and mirrored by SQL guard triggers; terminal states immutable | packages/shared/src/audit-state.ts; apps/api/db/migrations/0007_audits.sql | No |
| B4 | Final status rule: completed only if every module completed or not_applicable; else completed_partial | packages/shared/src/audit-state.ts (computeFinalStatus); POST /v1/internal/audits/:id/finish | No |
| B5 | Queue 'audit-run' and worker run-spec / module status / heartbeat / finish endpoints, signed worker token (scope, typ, expiry) | apps/api/src/audits/internal (audit-internal.module.ts and controller/service); apps/api/src/worker-auth/worker-token.ts; apps/api/src/queue | No |
| B6 | Audit worker consumes 'detect' and 'audit-run', has no DB credentials, runs the detector and reports each module; ModuleRunner interface and ModuleError(kind) | workers/audit-worker/src (runner.ts and the rest), package.json | No |
| B7 | Retry for infra errors only (3 attempts, 5/15/45 s) | packages/shared/src/audit-state.ts (RETRY, shouldRetry); workers/audit-worker/src | No |
| B8 | Per-module (900 s) and per-audit (3600 s) timeouts; heartbeat every 10 s, stale after 60 s | AUDIT_DEFAULTS in shared; audits.deadline_at; worker abort signal | No |
| B9 | Reconciler finds stale modules and overdue audits via read-only SECURITY DEFINER functions | apps/api/db/migrations/0007_audits.sql (audit_find_stale_modules, audit_find_overdue_audits); reconciler in apps/api/src/audits | No |
| B10 | Cancel is idempotent; queued audits cancel immediately; running audits cancel through the worker | POST /v1/audits/:id/cancel in apps/api/src/audits; abort handling in workers/audit-worker | No |
| B11 | Append-only audit_events with replay; SSE endpoint with Last-Event-ID / ?after, 15 s heartbeat, closes at a terminal event; Redis notify after commit | apps/api/src/audits/events (audit-events.service.ts, audit-events.module.ts); GET /v1/audits/:id/events | No |
| B12 | Progress screen /audits/[id] (live via EventSource, polling fallback, cancel button) and history /history | apps/web/src/app/audits/[id], apps/web/src/app/history; apps/web/src/lib/audits-api.ts | No |
| B13 | Tenant isolation for new tables (org_policies, snapshot_detections, audits, audit_modules, audit_events) and for the audit endpoints | tests/tenant-isolation (matrix, catalog, audit-state-machine, maintenance and audits-cross-tenant tests); 0007 also has BEFORE INSERT triggers so audit_modules and audit_events rows cannot reference another org's audit | No |
| B14 | Decision records and this file | docs/decisions/D-2026-11-audit-orchestration.md, D-2026-12-plan-engine-honesty.md, D-2026-13-sse-progress.md, docs/sprint-3-status.md, docs/known-unknowns.md | Not applicable (documents); not yet reviewed by the owner |

## Suggested first-run order (when testing is allowed)

Run in order; stop at the first failure.

1. `pnpm install` (a new lockfile is needed for the new packages; commit it).
2. `pnpm -r build` (builds shared, then detector, then workers). Fix type errors from the parallel authoring first.
3. Add to `.env`: WORKER_TOKEN_SECRET (32+ random characters, dev only), and optionally AUDIT_MODULE_TIMEOUT_SECONDS, AUDIT_TIMEOUT_SECONDS, HEARTBEAT_TIMEOUT_SECONDS. Compare with `.env.example`.
4. `docker compose -f infra/docker-compose.yml --env-file .env up -d` (Postgres, Redis, MinIO).
5. `pnpm --filter @audit/api migrate`, twice (0007 must be idempotent in the runner sense: second run applies nothing).
6. `pnpm typecheck`, then `pnpm test` and the tenant-isolation tests.
7. Start `pnpm --filter @audit/api dev`.
8. Start the ingest worker (`pnpm --filter @audit/ingest-worker start`) and the audit worker (`pnpm --filter @audit/audit-worker start`; check its package.json for the exact script name).
9. Start `pnpm --filter @audit/web dev`.
10. In the browser: sign up, create a project, upload a ZIP from fixtures/ (expect accepted, then a detection result appears on the project).
11. Run a new audit through the 5 wizard steps; confirm the plan preview shows modules as "will NOT run: not built yet" and the stack card shows the fixture's languages.
12. Watch the progress screen (or `curl -N` the events URL with the session cookie): expect audit.queued, audit.started, detect.completed, module.not_assessed per module, audit.completed, and a final status of completed_partial.
13. Cancel test: create an audit and cancel immediately (expect cancelled); disconnect the browser mid-stream and reconnect (expect replay without gaps).
14. Kill the audit worker mid-run and wait past the heartbeat timeout (expect the reconciler to mark the module and finish the audit).

## Known gaps and risks

- No test run yet. Expect typos, wrong imports and SQL errors on first run; the tables are a checklist, not a result.
- No scanner modules exist, so every audit is completed_partial. This is intended, not a bug.
- Module concurrency is 1 per audit.
- The detector runs on the host worker, not in a sandbox container. It reads files from the extracted snapshot as data only (no execution, no symlink following, per-file read cap 1 MiB, max 50000 files), but a parser bug would run with the worker's rights.
- The snapshot tar is extracted on the host by the audit worker (the ingest sandbox produced it from validated content). Extraction must reject links and paths outside the work directory; this is not verified.
- SSE connection caps are per API process, not shared across instances.
- No audit scheduling, no incremental or diff scans, no re-run from a previous audit.
- The internal endpoints (/v1/internal/*) are not blocked in code; they need a network rule at deploy time. The worker token is a second layer.
- Worker token lifetime versus audit length: no refresh path.
- The reconciler is not leader-elected; multiple API instances would each run it.
- audit_events and snapshot_detections have no retention until Sprint 11.
- Estimated seconds per module are rough placeholders, to be calibrated; AI cost is null.
- Profile contents (quick, standard, deep) are a product proposal, not owner-confirmed.
- The ingest-worker still needs Docker; the audit worker does not need it in Sprint 3 but later scanner sprints will.
- Carried from Sprint 2: CI corpus job needs a committed lockfile; no per-job S3 credentials; unconfirmed decisions D-2026-05 to 10.
- Decisions D-2026-11, 12 and 13 are proposals; the owner has not confirmed them.
