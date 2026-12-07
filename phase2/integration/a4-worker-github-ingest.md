# Integration notes: a4-worker-github-ingest (clone container, github-ingest job, history scan)

Staged under `phase2/`; nothing outside it was touched. Apply after the test run is finished. Paths below are live-repo paths.

## Staged files (copy to the same path without the `phase2/` prefix)

- `packages/shared/src/ingest-rules.ts` (copy of the ZIP validator's pure rules + `contentHashInput`)
- `packages/shared/src/secrets-history.ts` + `secrets-history.test.ts` (history rule id/wording, `deriveGitHistoryCheck`)
- `workers/ingest-sandbox/src/ingest-rules-parity.test.ts` (fails if `checks.ts` and `ingest-rules.ts` drift)
- `workers/audit-worker/src/jobs/github-tree.ts` + `.test.ts`, `github-ingest.ts` + `.test.ts`
- `workers/audit-worker/src/runners/secrets-history.ts` + `.test.ts`
- `workers/github-clone/{Dockerfile,clone.sh,README.md}`
- `workers/scanners/gitleaks/{Dockerfile.git,scan-git.sh,README-history.md}`

## 1. Shared barrel (`packages/shared/src/index.ts`)

Add: `export * from './ingest-rules.js';` and `export * from './secrets-history.js';`.
Names exported (check for clashes, none found in the Phase 1 barrel): `IngestViolation, safeLabel, normalizeEntryName, checkWindowsNames, pathDepth, checkPathLimits, collisionKey, CollisionTracker, excludeReason, EXCLUDED_SEGMENTS, EXCLUDED_BASENAMES, comparePaths, contentHashInput, NormalizeResult`; `GIT_HISTORY_RULE_PREFIX, isGitHistoryRuleId, historyRuleId, historyTitle, historyDescription, GitHistoryStatus, GitHistorySummary, GitHistoryCheckInput, GitHistoryCheckVerdict, deriveGitHistoryCheck, NO_GIT_HISTORY_CODE, NO_GIT_HISTORY_ZIP_REASON`.
Optional follow-up: make `workers/ingest-sandbox/src/checks.ts` re-export the shared rules and delete its copies (the parity test makes the current duplication safe).

Relied on from workstream A-shared (`github-api.ts`, other owners): `GITHUB_INGEST_QUEUE`, `GithubIngestJobData`, `GithubIngestResultRequestSchema` (with `history?: {bundleObjectKey, commitCount, truncated} | null`, `snapshot`, `manifest`, `avResult`, `errorMessage`).
Requests to that owner: (a) DONE in staging: the job schema accepts the contract field `wantHistory?: boolean` (and the worker-only `includeHistory`); without either, the worker default `GITHUB_HISTORY_ENABLED` applies; (b) the job data has no branch, so the API must keep the branch itself (sync record) to store it on the snapshot.

## 2. Env vars (worker side; add to `.env.example`; the API does not read them)

| Name | Rule | Fake example |
|---|---|---|
| `CLAMAV_DB_DIR` | required by github-ingest (exists in `.env.example`; the audit worker config did not read it before) | `./.cache/clamav-db` |
| `CLAMAV_IMAGE` | string, default `audit-clamav:local` | `audit-clamav:local` |
| `GITHUB_CLONE_IMAGE` | string, default `audit-github-clone:local` | `audit-github-clone:local` |
| `GITHUB_CLONE_BASE_URL` | https URL, default `https://github.com` | `https://github.com` |
| `GITHUB_CLONE_DOCKER_NETWORK` | docker network name `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`, default `bridge`; production: a network with github.com-only egress | `bridge` |
| `GITHUB_CLONE_TIMEOUT_SECONDS` | int 30..3600, default 900 | `900` |
| `GITHUB_HISTORY_ENABLED` | `true`/`false`, default `true` | `true` |
| `GITHUB_HISTORY_MAX_COMMITS` | int 1..20000, default 20000 | `20000` |
| `GITHUB_INGEST_CONCURRENCY` | int 1..8, default 1 | `1` |
| `GITHUB_INGEST_ENABLED` | `true`/`false`, read in `main.ts` only; default off so a worker without Docker network/ClamAV does not start the queue | `false` |
| `SCANNER_IMAGE_GITLEAKS_GIT` | string, default `audit-scanner-gitleaks-git:local` (read by `secrets-history.ts` through `loadHistoryConfig`, which also needs the existing `S3_*` and `AUDIT_TMP_DIR`) | `audit-scanner-gitleaks-git:local` |

Schemas: `GithubIngestConfigSchema` (`github-ingest.ts`) and `HistoryEnvSchema` (`secrets-history.ts`). Optionally merge into `workers/audit-worker/src/config.ts`; as staged they are independent so `config.ts` need not change. Do NOT add `GITHUB_APP_*` / `GITHUB_*_SECRET` names to the worker: the clone token comes from the API.

## 3. npm dependencies

None new. `audit-worker/package.json` already has `tar`, `bullmq`, `ioredis`, `@aws-sdk/client-s3`, `zod`. The parity test needs `@audit/shared` in `ingest-sandbox` (already a dependency).

## 4. Queue / worker registration (`workers/audit-worker/src/main.ts`)

```ts
import { loadGithubIngestConfig, startGithubIngestWorker } from './jobs/github-ingest.js';
// after `connection` and `s3` exist:
const githubWorker = process.env.GITHUB_INGEST_ENABLED === 'true'
  ? startGithubIngestWorker({ cfg: loadGithubIngestConfig(), connection, s3 })
  : null;
// in the SIGINT/SIGTERM handler: add `githubWorker?.close()` to the Promise.all list.
```
`startGithubIngestWorker` logs failed jobs itself. Queue name comes from `GITHUB_INGEST_QUEUE`. The API (owner a3) enqueues; job needs `attempts` (suggest 3) and a `workerToken` with scope `github`.

## 5. Worker token scope

`apps/api/src/worker-auth/worker-token.ts` (lines ~55 and ~110 accept only `detect|audit|delete`) and `worker-scope.decorator.ts` need the new scope `'github'` (owner a3). This job calls only `POST /v1/internal/github/clone-token` and `POST /v1/internal/github/ingest-result`, header `x-worker-token`. The history scan reuses the audit job's existing `audit` token (findings endpoint). No token is ever logged.

## 6. Secrets runner: how to call `runSecretsHistory` (live files to edit)

1. `packages/shared/src/audit-api.ts` `RunSpecSchema`: add `historyObjectKey: z.string().nullable().optional()` and `historyTruncated: z.boolean().nullable().optional()`.
2. `workers/audit-worker/src/api-client.ts` `RunSpecShape` (it is a zod object that STRIPS unknown keys): add the same two optional fields, otherwise the worker never sees them.
3. `apps/api/src/audits/internal/audit-internal.service.ts` `getRunSpec` (~line 124): select `object_key, history_object_key, history_commit_count` from `snapshots`; return `historyObjectKey: row.history_object_key ?? null` and `historyTruncated: row.history_commit_count !== null && row.history_commit_count >= 20000` (cap value = `GITHUB_HISTORY_MAX_COMMITS` default; says "truncated" when the history exactly equals the cap, the safe direction; no extra migration column needed).
4. `workers/audit-worker/src/runner.ts` `ModuleRunContext`: add `historyObjectKey?: string | null; historyTruncated?: boolean | null;` and in `jobs/audit-run.ts` `executeOnce` pass `historyObjectKey: spec.historyObjectKey ?? null, historyTruncated: spec.historyTruncated ?? null` into `runner.run({...})`. (`HistoryRunContext` in `secrets-history.ts` already has these two fields, so step 4 only makes them reachable from `ModuleRunContext`.)
5. `workers/audit-worker/src/runners/secrets.ts` `runSecrets`, after the file findings are posted (step 5) and before the return:
   ```ts
   import { runSecretsHistory } from './secrets-history.js';
   const history = await runSecretsHistory(ctx); // never throws for scan problems; throws ModuleError only on cancel
   ```
   In the returned `summary` delete the line `gitHistoryAssessed: false` and spread `...history.summary` instead (for ZIP snapshots this still yields `gitHistoryAssessed: false, gitHistoryStatus: 'no_history'`). Keep `outcome: 'completed'` even when `history.status === 'failed'` (the history check becomes `error`; the file result stays valid). Update `secrets.test.ts` expectations accordingly (it asserts `gitHistoryAssessed: false`, still true without a key; add `gitHistoryStatus: 'no_history'`). Consider raising `AUDIT_MODULE_TIMEOUT_SECONDS` default when history is on (the history container has its own 15 min backstop inside the module timeout).
6. Scripts: `scripts/build-scanner-images.sh` / `.ps1`: add `docker build -f workers/scanners/gitleaks/Dockerfile.git -t audit-scanner-gitleaks-git:local workers/scanners/gitleaks` and `docker build -t audit-github-clone:local workers/github-clone`.

## 7. API check derivation (live files, exact)

History findings are normal module 06 rows whose `rule_id` starts with `hist-` (`isGitHistoryRuleId`). The API must stop counting them as file findings and derive the history check with the shared function:

- `apps/api/src/security/security.mapper.ts`: replace `gitHistoryCheck()` (line ~196) by a version taking `{ moduleStatus, moduleReasonCode, moduleReason, summary, historyFindingCount, sourceType }` that returns `{ checkId: 'secrets_in_git_history', name: 'Secrets in git history', ...deriveGitHistoryCheck(input) }`. `NO_GIT_HISTORY_REASON`/`NO_GIT_HISTORY_CODE` there equal the shared constants (D-2026-15 wording is kept for ZIP).
- `apps/api/src/security/security.service.ts` (`toProjectDto` ~line 120-130 and the queries above it): load `audit_modules.result_summary` of module 06 for the latest audit and `projects.source_type`; split the count query into file findings (`rule_id NOT LIKE 'hist-%'`) and history findings (`rule_id LIKE 'hist-%'`); pass the FILE count to `deriveFilesCheck(...)` (currently `summary.total`) and the history count to the history check. The summary totals shown to users may keep counting both; the findings list may keep both (title already says "(git history)").
- `apps/api/src/overview/check-results.service.ts`: `AuditModuleRowLite` + its SELECT (line ~125) gain `result_summary`; the findings count query (~133) becomes `count(*) FILTER (WHERE rule_id NOT LIKE 'hist-%') AS n, count(*) FILTER (WHERE rule_id LIKE 'hist-%') AS n_history` per module; `ModuleFacts` gains `historyFindingCount` and `sourceType` (join `projects` via `audits.project_id`); in `deriveModuleChecks` (~line 112-118) use `deriveFilesCheck(state, facts.findingCount)` with the file-only count and the new history check instead of `gitHistoryCheck()`. Update the comment above `deriveModuleChecks` ("always not_assessed").
- Specs to update: `security.mapper.spec.ts`, `security.service.spec.ts`, `checks-scores.hook.spec.ts` (clean ZIP still expects `not_assessed` / `no_git_history_in_upload`: keep), plus new cases for assessed/failed/truncated.
- `apps/api/src/findings/promotion.service.ts`: verify the severity/rule lookup tolerates the new rule ids `hist-*` (assumed to fall back to the scanner's severity; unverified).
- `apps/web/src/components/security/outcome-from-check.ts` (`no_git_history_in_upload` -> fixed ZIP text) and `SecretsChecks.tsx`: show the API's `reason` for this code (GitHub projects get different wording) and show `reason` on a passed history check (it states the assessed scope / truncation).
- `docs/decisions/D-2026-15-git-history-for-zip.md`: needs a follow-up record (option B chosen, sandbox and limits as in this staging).

## 8. Retention and deletion (privacy-critical)

The history bundle holds more secrets than a working tree. Everything that deletes a snapshot object must also delete `snapshots.history_object_key`:
- `apps/api/src/org-settings/deletion-internal.service.ts` (~line 81 selects `object_key`; ~line 130 sets `object_deleted_at`): list `history_object_key` as an extra `{ bucket: 'workspaces', key }` in the spec objects; `workers/audit-worker/src/jobs/delete-source.ts` needs no change (it deletes what the spec lists).
- `apps/api/src/org-settings/retention-sweeper.service.ts` and `source-retention-zero.hook.ts` follow the same rows (`object_deleted_at`): confirm they use the same deletion path.

## 9. CI (`.github/workflows/ci.yml`)

- Unit tests: nothing new (vitest picks up the new specs).
- Add a job step (no run of the containers): `docker build -t audit-github-clone:local workers/github-clone` and `docker build -f workers/scanners/gitleaks/Dockerfile.git -t audit-scanner-gitleaks-git:local workers/scanners/gitleaks`.
- Optional syntax check: `sh -n workers/github-clone/clone.sh && sh -n workers/scanners/gitleaks/scan-git.sh`.

## 10. Not applicable / none

IMPLEMENTED_MODULES / MODULE_CHECKS: no change (module 06 and both checks already exist). Nest modules: none from this part. Web menu: none. Route order: none. Migration: none (0016 is owned by a2; this part only needs `snapshots.history_object_key` and `history_commit_count`, which the contract lists).

## 11. Behaviour the integrator must know

- The tree check mirrors the ZIP rules, but symlinks and special files are skipped and counted (`excludedReasons.symlink`, `excludedReasons.special_file`), and an excluded folder (node_modules, .git) is counted once and not walked. Rejection codes reused: `too_many_files`, `file_too_large`, `uncompressed_too_large`, `path_too_deep`, `path_too_long`, `name_collision`, `invalid_filename`, `empty_archive`, `malware_detected`. The `REJECTION_INFO` texts in `packages/shared/src/ingest.ts` talk about "the ZIP"; the web needs repository wording when the snapshot source is GitHub.
- Names that the ZIP validator rejects (case-only collisions, Windows reserved names, `:` in names, control characters) also reject a repository. That can reject legitimate repos; relax in `github-tree.ts` only with a decision record.
- The snapshot tarball contains only the accepted files, with no directory entries (the workspace extractor allows at most `maxFiles + 1` entries).
- History is built from the PINNED commit only (`refs/heads/pinned`), at most 20000 commits; the bundle is not virus-scanned (ClamAV cannot read packfiles); submodules and LFS objects are not fetched.
- UNVERIFIED and to confirm on the first real run (also commented in the files): fetch of a commit by SHA from GitHub; `git checkout-index` with `GIT_DIR`+`GIT_WORK_TREE` on a bare repo; `git bundle create` from a `--depth` repository (failure degrades to "history not available", never to passed); `gitleaks git` flags and bare-repo path; Debian/Alpine image tags and missing digest pins; `x-access-token` Basic auth for installation tokens; ClamAV memory of 2g.
- Docker Desktop cannot enforce a destination allow-list for the clone container; production needs an egress policy (see `workers/github-clone/README.md`).

## 12. Live files read and relied on

`docs/HANDOFF.md`, `docs/decisions/D-2026-15-git-history-for-zip.md`, `packages/shared/src/{ingest.ts,mask.ts,finding.ts,findings-api.ts,audit-api.ts,outcome.ts,index.ts}`, `workers/ingest-sandbox/src/{checks.ts,validate.ts,plan.ts,index.ts}`, `workers/ingest-worker/src/{worker.ts,pack.ts,av-runner.ts,sandbox-runner.ts}`, `workers/clamav/{Dockerfile,scan.sh}`, `workers/audit-worker/src/{main.ts,config.ts,api-client.ts,runner.ts,log.ts,workspace.ts,jobs/audit-run.ts,jobs/delete-source.ts,runners/secrets.ts,runners/secrets.test.ts,sandbox/container.ts}`, `workers/scanners/{src/index.ts,src/paths.ts,gitleaks/Dockerfile,gitleaks/README.md,gitleaks/src/adapter.ts}`, `apps/api/src/{security/security.mapper.ts,security/security.service.ts,overview/check-results.service.ts,audits/internal/{audit-internal.service.ts,findings-internal.service.ts},worker-auth/*,org-settings/deletion-internal.service.ts}`, `docs/test-run/CONTRACT-CHANGES.md`, `.env.example`.
