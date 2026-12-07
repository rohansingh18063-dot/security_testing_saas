# Integration note: 4a-sandbox-mode-b (Mode B sandbox build/test runner)

**NOT APPROVED to run customer code until gate G4 passes. Everything is built, nothing was run.** All new code is
inert while `FEATURE_MODE_B_ENABLED=false` (default). See `docs/sandbox-gate-G4.md`.

## Staged files (merge by copying phase37/ paths onto the repo root)
`apps/api/src/sandbox/**`, `apps/api/db/migrations/0026_sandbox_runs.sql`, `packages/shared/src/sandbox.ts`,
`workers/sandbox-runner/**`, `infra/sandbox/**`, `docs/sandbox-gate-G4.md`.

> REVIEW NOTES (Phase 4 review): (a) 4b's `internal/remediation/*` uses its own worker scope `remediation`; `sandbox` stays run-bound only. (b) `SandboxModule` must export `SandboxGateService` (4b binds `MODE_B_GATE` to `isAllowed`). (c) `claim` now commits the `refused` event before returning 403 (it was rolled back before). (d) A run left `running` by a crashed runner has no reaper: add a timeout sweep (open item).

## 1. Shared barrel (`packages/shared/src/index.ts`)
`export * from './sandbox';` Provides: `SANDBOX_RUN_QUEUE`, status/phase/stack consts, `SANDBOX_COMMANDS`, `SANDBOX_LIMITS`,
`SANDBOX_REPORT_PATHS`, zod schemas (`TestSummarySchema`, `CoverageSummarySchema`, `PhaseResultSchema`,
`SandboxResultRequestSchema`, `SandboxRunRequestSchema`, `SandboxOptInRequestSchema`), DTO types, `SANDBOX_NOT_APPROVED_NOTICE`, `SandboxRunJobData`.

## 2. Worker token (`apps/api/src/worker-auth/worker-token.ts` + `worker-scope.decorator.ts`)
- `WorkerScope` additions (`'sandbox'` and optional `sandboxRunId?: string`) are part of the single consolidated edit in `integration/WORKER-SCOPE-EDIT.md`; do not apply separately.
- `signWorkerToken` scope whitelist, payload encode/verify and `verifyWorkerToken` must carry `sandboxRunId`; a `sandbox` token without it is rejected.
- Then remove the two casts: `scope: 'sandbox' as never` in `sandbox-internal.controller.ts` and `as unknown as Parameters<...>` in `sandbox-queue.service.ts`.
- Add tests next to `worker-token.spec.ts`: sandbox token verifies only on `'sandbox'` routes; audit/github tokens cannot call `/v1/internal/sandbox/*`.

## 3. Nest
- `AppModule` imports `SandboxModule`. It needs `ConfigService` (ConfigModule global), `DbModule`, `AuthModule` (exports `RolesGuard`).
- Imports `SYSTEM_USER_ID` from `../ingest/ingest.service` (same as api-inventory-internal).
- Routes: public `GET /v1/sandbox/gate`, `POST /v1/sandbox/opt-in|opt-out|g4-acknowledge` (owner only, CSRF), `POST /v1/sandbox/runs` (gate guard),
  `GET /v1/sandbox/runs`, `GET /v1/sandbox/runs/:id`, `GET /v1/sandbox/runs/:id/checks`;
  internal `POST /v1/internal/sandbox/runs/:id/{claim,result,error}` (worker token, `@SkipCsrf`).
- Route order: no catch-all and no `:param` collision with other controllers (`sandbox/*` and `internal/sandbox/*` prefixes are unique).
- Reverse proxy must block `/v1/internal/*` publicly (same rule as other internal routes).
- Optional: fold `SandboxQueueService` into `QueueService` (own Redis connection today so no hub file is edited).

## 4. Env (`apps/api/src/config/env.schema.ts`, `.env.example`; runner has its own schema in `workers/sandbox-runner/src/config.ts`)
| Name | Rule | Fake example | Default |
| --- | --- | --- | --- |
| `FEATURE_MODE_B_ENABLED` | `'true'`/`'false'` to boolean | `false` | `false` |
| `SANDBOX_G4_REPORT_REF` | optional string 3..200, opaque pen-test report id | `G4-FAKE-REPORT-001` | unset (gate closed) |
| `SANDBOX_REGISTRY_PROXY_URL` | optional URL, proxy base | `http://registry-proxy:8080/` | unset (installs offline) |
| `SANDBOX_WORKER_ENABLED` | runner only, bool | `false` | `false` |
| `SANDBOX_RUNTIME` | runner: `gvisor`/`docker`/`firecracker` | `gvisor` | `gvisor` |
| `SANDBOX_ALLOW_PLAIN_DOCKER` | runner: bool, lab only | `false` | `false` |
| `SANDBOX_IMAGE` | runner | `audit-sandbox-run:local` | same |
| `SANDBOX_SECCOMP_PROFILE` / `SANDBOX_APPARMOR_PROFILE` / `SANDBOX_REGISTRY_NETWORK` | runner | `./infra/sandbox/seccomp-sandbox.json` / `audit-sandbox` / `audit-sandbox-egress` | seccomp path set, others unset |
| `SANDBOX_MAX_SNAPSHOT_BYTES`, `SANDBOX_CONCURRENCY` | runner | `209715200`, `1` | same |
`FEATURE_MODE_B_ENABLED` must be read through the same boolean transform as the other `FEATURE_*` flags (the service also accepts the string `'true'`).

## 5. npm deps
`@audit/sandbox-runner`: `@audit/shared` workspace, `@aws-sdk/client-s3` `^3.600.0` (match audit-worker; TODO pin on first install), `bullmq` `^5.8.0`, `ioredis` `^5.4.0`, `zod` `^3.23.8`; dev: `tsx`, `typescript`, `vitest` (as audit-worker). Add to `pnpm-workspace.yaml` globs only if `workers/*` is not already covered. No new runtime dependency in the API (`bullmq`, `ioredis`, `pg`, `zod` already used). Test parsers are dependency-free on purpose.

## 6. Queue / worker / registrations
- Queue `sandbox-run` (`SANDBOX_RUN_QUEUE`), attempts 1 (customer code is never silently re-run). Consumer: `pnpm --filter @audit/sandbox-runner start`, a separate host process from audit-worker, deployed ONLY on dedicated sandbox hosts.
- Add to `scripts/` a start script and to `infra/` compose profile `sandbox` (not part of default `docker compose up`). Image builds: see `infra/sandbox/image/Dockerfile` header.
- No audit-worker runner registration: Mode B runs are requested from the Test audit page, not as an audit module run.

## 7. Module 12 / checks
Module 12 owner (Test audit static) adds execute-mode check ids to its `MODULE_CHECKS['12']` entry (advisory unless run): `tests_executed`, `tests_pass`, `coverage_measured` (all `mandatory: false`).
Outcomes come from `deriveExecuteChecks` in `apps/api/src/sandbox/sandbox-checks.ts` (exposed at `GET /v1/sandbox/runs/:id/checks`). A finish hook or the Module 12 service should map them into the check-results table; they are NOT written there by this builder. Rules baked in: no report is `not_assessed`, never `passed`; infrastructure error is `error`; coverage is "measured", no threshold invented (Module 21 policy decides). Not added to `IMPLEMENTED_MODULES` (Module 12 owner decides when static checks ship).

## 8. Web (not mine; another builder or integrator)
Menu entry under Test audit: "Run tests in sandbox (Mode B)". Page must start with a "What is this page?" box, show `gate.notice` and `gate.reason` always, show the four gate steps with plain wording, disable the run button unless `allowed`, and render run output as plain text with "output may be incomplete or redacted" and "results come from the repository's own test report and are not independently verified". Never show "passed" for `not_assessed`. Pastel theme per module theme.

## 9. CI
Add job running `pnpm --filter @audit/sandbox-runner typecheck test` (tests are fast, no Docker). Do NOT run the escape suite or build the sandbox image in default CI. Optional manual workflow for the pen-test lab only.

## 10. Migration
`0026_sandbox_runs.sql`: tables `sandbox_optins`, `sandbox_g4_acks`, `sandbox_runs`, `sandbox_run_events`, `sandbox_run_results`. All RLS ENABLE+FORCE, USING+WITH CHECK, `audit_app` SELECT/INSERT only (append-only; no UPDATE/DELETE). Needs `audit_log` (0002), `projects`, `snapshots` (0006). Uses `pg_advisory_xact_lock` instead of `SELECT FOR UPDATE` because there is no UPDATE grant. Trigger functions `sandbox_runs_check_parent`, `sandbox_child_check_run` (cross-tenant FK guard). Sequence grant for `sandbox_run_events_id_seq`.

## 11. Gate behaviour
Customer code runs only if ALL: `FEATURE_MODE_B_ENABLED=true`; `SANDBOX_G4_REPORT_REF` set; org's latest opt-in row enabled; org acknowledged the CURRENT reference. Checked in `SandboxGateGuard`, again inside the request transaction, again at worker `claim` (writes a `refused` event if closed), and the runner will not start without flag + worker switch + reference. Written tests: `sandbox-gate.service.spec.ts`, `sandbox-checks.spec.ts`, runner `config-and-parity.test.ts` (fail-closed start), `docker-args.test.ts` (hardening), `run-plan.test.ts`. TODO (not written, needs DB): integration test that RLS blocks cross-tenant reads of the five tables and that `refused` is written at claim; add to the Phase 4 test pass.

## 12. Legally sensitive
Running customer code and (optional) contacting public registries on their behalf; the in-product risk acknowledgement text (`noticeVersion`) needs legal wording; customer terms must state Mode B executes their code and outputs are customer-attested. Storing test failure NAMES (not messages) and redacted output tails: confirm retention with the data-retention policy (these rows have no delete path today; deletion by org deletion cascade only).

## 13. Open questions
1. Hosting for dedicated sandbox hosts (gVisor on VMs vs Firecracker on bare metal): owner decision, blocks G4 scheduling.
2. Who is the independent tester and when; what is the report id format (assumed opaque string).
3. Should acknowledgements require two owners? Currently one org owner.
4. Retention and deletion of `sandbox_runs` history (append-only now).
5. Module 12 owner: confirm the three check ids and that coverage threshold policy lives in Module 21.
6. `--log-driver none` with attached stdout, seccomp profile completeness for pnpm/pytest, registry-proxy `sub_filter` behaviour, AppArmor profile parse: all unverified (marked TODO(pin on first install)).
