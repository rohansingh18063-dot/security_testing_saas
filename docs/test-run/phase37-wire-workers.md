# Phase 3-7 wiring: audit-worker, scanners, rules, scripts (key: workers)

Edits only; nothing installed or run.

## Changes
- workers/audit-worker/src/runners/index.ts: registered 02/11/19 as withBreadth(t2 runner), 20 and 12 bare, live runners 07/08/15 (createLiveRunners; refuse with not_assessed while FEATURE_LIVE_SCAN_ENABLED is off), advisory runners 14/17/18/21.
- workers/audit-worker/src/api-client.ts: `postAdvisory?` (optional on ApiClient so Phase 1-2 test doubles still typecheck; 60 s timeout floor), plus `getJob`/`postVerification` (RemediationApiMethods, returned by createApiClient) for the verify-fix job.
- workers/audit-worker/src/jobs/verify-fix-worker.ts (NEW): `startVerifyFixWorker`, queue `remediation-verify` (plan C4), job data VerifyFixJobData + workerToken, no Mode B test runner injected (tests report unavailable).
- workers/audit-worker/src/main.ts: ai-triage worker only when FEATURE_AI_ENABLED=true; verify-fix worker always started (idle unless the API enqueues); both added to shutdown. sandbox-run is NOT consumed here (belongs to @audit/sandbox-runner).
- workers/audit-worker/src/config.ts: `FEATURE_AI_ENABLED` (default false). Not added to ScannerEnvSchema.
- workers/audit-worker/package.json: `@audit/live-runner: workspace:*` (needed by runners/live/live-tools.ts). Install step required.
- workers/audit-worker/src/runners/appsec.ts: C16 filter `isOtherModuleRule` (last id segment starts with `t2-`, or breadthRuleOf matches) applied after adapter.parse, before posting.
- workers/live-runner/tsconfig.json: was extending ../scanners/tsconfig.json (rootDir pinned to scanners, would fail tsc); now extends ../../tsconfig.base.json like sandbox-runner.
- scripts/build-scanner-images.sh/.ps1: opt-in names live-lighthouse, live-zap, live-axe, live-k6 (audit-live-<tool>:local) and sandbox (audit-sandbox-run:local, --target run, repo-root context). Defaults unchanged.

## Verified on disk, no change needed
- pnpm-workspace.yaml already globs workers/* and tools/*; names @audit/sandbox-runner and @audit/live-runner, scripts (test, typecheck) present; sandbox-runner tsconfig extends base.
- Root package.json uses `pnpm -r --if-present`, so tools/ai-metrics (typecheck, test) is covered; no root script added.
- All 57 rule ids in rules/semgrep/{auth,errors,reliability,ai-security,test-audit} start with `t2-`.

## Decisions where notes conflict
- Plan 1.4.10 put the C16 filter in workers/scanners/semgrep adapter.ts. Not done there: semgrepAdapter is reused by the T2 runners and the breadth runner, which need those same rule ids, so an adapter filter would silently drop all their findings. Filter lives in the AppSec runner only. Anyone else calling semgrepAdapter for module 01 must filter too.
- Plan 1.4.10 third bullet (language-scan.ts, module 01 not_applicable for Java/Go-only repos): left unchanged. Module 01 rules cover JS/TS/Python only, breadth findings are posted under 02/11/19 by withBreadth, so 01 not_applicable is honest.
- Module 15: no static runner exists; only the live runner is registered.
- Live runners are registered bare (they already refuse without the flag/guard).

## Open items
- Module 01 still EXECUTES all rule folders (container uses `--config /rules`); only results are filtered. Cost only. Cleaner: separate mounts (deferred, C16).
- API-side VERIFY_FIX_QUEUE is still the UNBOUND stub (503); someone must bind it to BullMQ queue `remediation-verify` with job data {patchId, orgId, snapshotId, modeB, workerToken}. The constant name lives in workers/audit-worker/src/jobs/verify-fix-worker.ts, not in shared.
- Token scope for verify jobs must be 'remediation' (WORKER-SCOPE-EDIT.md); 4b controller still has `'remediation' as never` cast.
- runners/t2 tests and ai-triage have no job-level test (3c note 8).
- Unverified until typecheck: ApiClient & RemediationApiMethods return type vs capturingClient cast; `AdvisoryIngestRequest`, `VerificationResultRequest`, `VerifyFixJobSpec` exported from the shared barrel (VerifyFixJobData confirmed in remediation.ts).
