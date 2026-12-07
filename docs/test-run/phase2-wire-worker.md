# Phase 2 wiring: worker and scanners (nothing installed or run)

## Edited
- workers/audit-worker/src/runners/index.ts: registered 03 apiDiscoveryRunner, 04 dbStaticRunner, 09 qualityRunner, 10 architectureRunner next to 06/05/01/13; comment updated.
- workers/audit-worker/src/api-client.ts: merged postArchitecture, postQuality, postApiInventory, postDbSchema as real ApiClient methods (same paths/timeouts as the snippets); RunSpecShape declares optional nullable historyObjectKey/historyTruncated (zod strips unknown keys); new exported type WorkerRunSpec (RunSpec plus the two fields, because shared RunSpecSchema does not have them); exported alias types Phase2ApiMethods / Phase2CApiMethods (Pick<ApiClient,...>).
- workers/audit-worker/src/api-client.phase2.ts, api-client.phase2-c.ts: content replaced by a one-line comment plus `export {}`. Runners/tests that imported types from them now import the aliases from api-client.js (runners/{quality,architecture,api-discovery,db-static}.ts, quality.test.ts, architecture.test.ts).
- workers/audit-worker/src/runner.ts: ModuleRunContext gained optional historyObjectKey, historyTruncated.
- workers/audit-worker/src/jobs/audit-run.ts: spec typed WorkerRunSpec, passes the two history fields into runner.run (null when absent). jobs/audit-run.test.ts: ApiClient literals got stubs for the four new methods (no assertion changed).
- workers/audit-worker/src/runners/secrets.ts: calls runSecretsHistory(ctx) after posting file findings; summary spreads history.summary instead of fixed gitHistoryAssessed:false (ZIP => gitHistoryAssessed:false, gitHistoryStatus:'no_history'). outcome stays 'completed'. secrets.test.ts: expectations gained gitHistoryStatus:'no_history'.
- workers/audit-worker/src/runners/quality/adapters.ts: CONFLICT in notes (b3 expected parseQualityMetrics/parseArchitecture(raw); b2 exports parseQualityDocument(raw,ctx) and parseArchitecture(raw,opts) with richer results). Adapted here with thin mappings; a tool that did not run (assessment.metrics false, metrics null, assessed false) throws, so the runner reports a 'tool' error, never "no issues".
- workers/audit-worker/src/config.ts: new env SCANNER_IMAGE_QUALITY (default audit-scanner-quality:local), GITHUB_INGEST_ENABLED (default false), GITHUB_CLONE_IMAGE, SCANNER_IMAGE_GITLEAKS_GIT, GITHUB_HISTORY_MAX_COMMITS (default 20000). Not added to ScannerEnvSchema (would break literal ScannerConfig mocks in tests). No GITHUB_APP_* names.
- workers/audit-worker/src/main.ts: starts startGithubIngestWorker (concurrency from GITHUB_INGEST_CONCURRENCY, default 1) only when GITHUB_INGEST_ENABLED=true; AUDIT_TMP_DIR and CLAMAV_DB_DIR resolved to absolute paths first (bind mounts); closed in the shutdown Promise.all.
- workers/scanners/src/index.ts: exports and registers qualityAdapter ('quality', 09) and apiRoutesAdapter ('semgrep-api-routes'); exports parseQualityDocument, parseArchitecture, parseApiRoutes, constants and types per b2/c1.
- workers/scanners/semgrep/src/adapter.ts (+ one test in adapter.test.ts): skip results whose rule id's last segment starts with `api-route-` (REQUIRED by c1/c3, else module 01 gets noise). Outside the stated list but required.
- scripts/build-scanner-images.sh and .ps1: default now also quality, gitleaks-git (Dockerfile.git, tag audit-scanner-gitleaks-git:local), github-clone (audit-github-clone:local).
- README.md: Phase 2 images/env paragraph.
- workers/audit-worker/package.json: no change (a4/b3/c3 list no new dependencies).

## Open items
- w2 (API): audit-internal.service.ts getRunSpec does not return historyObjectKey/historyTruncated yet (select history_object_key, history_commit_count; truncated = count >= GITHUB_HISTORY_MAX_COMMITS). Also packages/shared/src/audit-api.ts RunSpecSchema should gain the two optional fields (then WorkerRunSpec can become RunSpec). Until then history is never scanned (safe: 'no_history').
- Incremental scans NOT wired: the incremental-base endpoint does not exist and targets.sh is unverified in the image (d5/plan item 21). appsec.ts, semgrep Dockerfile, ModuleRunContext.incremental untouched; module 01 stays full.
- Not done (not mine): .env.example new names, shared barrel/IMPLEMENTED_MODULES, tests/tenant-isolation README merge (docs/phase2/notes/README-phase2.md), ci.yml image build steps, ingest-sandbox checks.ts re-export.
- Type compatibility of scanners ArchNode/ArchEdge with shared ArchitectureNodeDto/EdgeDto is structurally identical by reading but unverified by tsc; requires shared barrel exports (architecture-api, api-inventory-api, db-schema-api) from the shared integrator.
- Worker env GITHUB_INGEST_ENABLED requires the 'github' worker-token scope in the API.
