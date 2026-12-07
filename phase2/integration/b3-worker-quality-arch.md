# b3-worker-quality-arch (workstream B, worker runners for modules 09 and 10)

All paths below are relative to `phase2/`; copy to the same path in the repo. Tests are written, not run.

## Staged files
- workers/audit-worker/src/runners/quality.ts (`qualityRunner`, `createQualityRunner`, `clampQualityFinding`)
- workers/audit-worker/src/runners/architecture.ts (`architectureRunner`, `createArchitectureRunner`)
- workers/audit-worker/src/runners/quality/shared-run.ts (one container run per audit, in-memory report cache, applicability rule)
- workers/audit-worker/src/runners/quality/sanitize.ts (caps, path checks, evidence downgrade)
- workers/audit-worker/src/runners/quality/types.ts, adapters.ts (the seam to b2, see below)
- workers/audit-worker/src/api-client.phase2.ts (`Phase2ApiMethods`, `createPhase2ApiMethods`: keep as a real file)
- tests: runners/quality.test.ts, runners/architecture.test.ts, runners/quality/sanitize.test.ts, runners/quality/shared-run.test.ts

## 1. Runner registration (workers/audit-worker/src/runners/index.ts)
    import { qualityRunner } from './quality.js';
    import { architectureRunner } from './architecture.js';
    registry.set('09', qualityRunner);
    registry.set('10', architectureRunner);
Also update the comment above the registry.

## 2. api-client.ts (live) - two small edits
1. Add `import { createPhase2ApiMethods, type Phase2ApiMethods } from './api-client.phase2.js';`, change to
   `export interface ApiClient extends Phase2ApiMethods { ... }`.
2. In the object returned by `createApiClient`, add `...createPhase2ApiMethods(call, auditPath, o.timeoutMs),`.
   (`call` has the signature of `CallFn` in api-client.phase2.ts: `(method, path, body?, timeoutMs?) => Promise<unknown>`; it is the existing local helper.)
Endpoints used: `POST /v1/internal/audits/:id/architecture` (timeout >= 60 s), `POST /v1/internal/audits/:id/quality` (>= 30 s). Owner: b5.
Both are expected to be idempotent (ON CONFLICT DO NOTHING) because the client retries network/5xx errors.
The runners cast `ctx.api` to `ApiClient & Phase2ApiMethods`, so they also compile before this merge; the cast is harmless afterwards.

## 3. Seam to workstream b2 (scanner package) - UNVERIFIED NAMES
`runners/quality/adapters.ts` re-exports from `@audit/scanners` (workers/scanners/src/index.ts barrel must export them):
- `qualityAdapter: ScannerAdapter` (name = scanner label, moduleId '09'; parses the text of /out/quality.json)
- `parseQualityMetrics(raw: string | object): { metrics: CodeQualityDto['metrics']; truncated: boolean }`
- `parseArchitecture(raw: string | object): Record<'folders'|'modules'|'system', { nodes: ArchitectureNodeDto[]; edges: ArchitectureEdgeDto[]; truncated: boolean }>` (parses /out/architecture.json)
If b2 used other names or shapes, change only adapters.ts (or add a thin mapping there). Shapes are in runners/quality/types.ts.
Scanner container contract assumed: image runs on `/scan` (ro) and writes `/out/quality.json` and `/out/architecture.json`, exits 0 even when it finds issues,
carries label `org.audit.scanner.version`. Paths in the JSON may be relative or start with `/scan/` (the runner strips that prefix; anything absolute or with `..` is dropped).

## 4. Env vars (read in shared-run.ts like appsec.ts reads SCANNER_IMAGE_SEMGREP, because config.ts is an integrator file)
- `SCANNER_IMAGE_QUALITY` - optional, non-empty string, default `audit-scanner-quality:local` (image built from workers/scanners/quality by b2).
  Optional tidy-up: add it to `EnvSchema` + `ScannerEnvSchema.pick` in config.ts, then `loadQualityConfig` can use it directly. Add `SCANNER_IMAGE_QUALITY=audit-scanner-quality:local` to .env.example and `scripts/build-scanner-images`.
No other new variables. No new npm dependencies (node:crypto, node:fs only).

## 5. Behaviour the integrator and reviewers should know
- One container run for both modules: `obtainQualityReports` caches the in-flight run per (auditId, workspace dir) in worker-process memory, reads both reports (regular files only, 64 MB cap each, lstat guard against planted symlinks)
  and deletes the job dir at once. Entry is released when both modules have taken it, and after 10 minutes. If the cached run failed or is missing, the runner runs the container itself.
  Deviation from "cache the output dir": the report text is cached instead, so a lone module (only 09 or only 10 selected) cannot leave a directory behind. Multiple worker processes each run once.
- Container limits for this image: `memory: '2g'`, `cpus: '2'` (dependency-cruiser builds the graph in memory), 10 min wall clock, tmpfs default 256m. Network none, read-only workspace, user 65532 come from the shared sandbox helper.
- Applicability: no JS/TS/Python file -> `not_applicable` (`no_supported_source_files`); Python files only -> `not_assessed` (`language_not_supported`, because the scanner understands JS/TS imports only: an empty graph must not look like "no structure"). A truncated language walk never concludes "none".
- Module 09 findings are clamped to severity <= low and confidence <= likely, `raw` is dropped, moduleId forced to '09'. Metrics are posted after the findings; module outcome is `completed` only after both posts succeeded.
- Module 10 always posts all three diagrams (`folders`, `modules`, `system`) in one request: `{ moduleId:'10', scanner:'audit-quality', scannerVersion, diagrams:[{diagram,nodes,edges,truncated}] }` (matches `ArchitectureIngestRequestSchema`).
  Sanitiser: unknown kinds/dangling edges/duplicates dropped; a `confirmed` edge without relative file + line, or with kind `inferred`, is downgraded to `inferred` (the DB has the same CHECK); 2000 nodes (largest kept) / 10000 edges (confirmed first) with `truncated: true`.
- Metrics request: `{ moduleId:'09', scanner:'audit-quality', scannerVersion, metrics, truncated }` (matches `QualityIngestRequestSchema`; caps 500/500/200 cycles of 2..50/1000; over-long cycles are dropped whole and set `truncated`; complexity must be >= 1).
- Both runners never log finding fields, labels or paths; errors use fixed messages (parser/stderr text is never forwarded).
- Reason codes `no_supported_source_files` / `language_not_supported` are free text to the orchestrator; the API/web may map them to plain-language copy.

## 6. Other hub edits (listed here for completeness; owned by other parts)
- Worker token scope: internal endpoints use existing scope `audit` (b5 adds the routes). No scope change from this part.
- MODULE_CHECKS / IMPLEMENTED_MODULES: from b1/b5 notes ('09','10' only after both runners above are registered).
- Web menu, CI, main.ts, route order: none in this part. CI: the scanner image build/smoke job for `workers/scanners/quality` belongs to b2.
- Worker docker-compose / deployment: nothing new; the quality image is built next to the other scanner images.

## 7. Live files read and relied on (re-check if the test run changed them)
workers/audit-worker/src/runners/{secrets,appsec,dependencies,index}.ts and appsec.test.ts (patterns), runners/appsec/language-scan.ts (`scanLanguages`, `LanguageScan` imported by path),
runner.ts (`ModuleError`, `ModuleRunContext`, `ModuleRunResult`), api-client.ts (`ApiError`, `call`, `auditPath`), config.ts (`loadScannerConfig`),
sandbox/container.ts (`runScannerContainer` options `memory`, `cpus`, `isDaemonUnreachable`, `ContainerError`), packages/shared finding.ts (`NormalizedFinding`, `ScannerAdapter`),
phase2/packages/shared/src/architecture-api.ts (b1: `ArchitectureIngestRequest`, `QualityIngestRequest`, DTO types - must be exported from the shared barrel; `Severity` comes from finding.ts via the barrel).
