# d5-worker-incremental (incremental scans, module 01 only)

Staged files (copy from phase2/ to the same path in the repo):
- workers/audit-worker/src/incremental/changed-files.ts, targeted-scan.ts, equivalence.test.ts, targeted-scan.test.ts
- workers/scanners/semgrep/targets.sh (+ README-targeted.md), docs/incremental-scans.md

## Prerequisites from other parts
- packages/shared/src/index.ts barrel must export (owner d1/shared): `diffSnapshots`, `SnapshotFileEntry`
  (snapshot-diff.ts) and `INCREMENTAL_MODULES`, `supportsIncremental`, `decideScanMode`, `mergeIncrementalFindings`
  (incremental.ts). The staged files import them from '@audit/shared'.
- Migration 0019 snapshot_manifests and an ingest hook that writes the manifest (JSON array of {path, sha256, size}) to
  bucket 'workspaces'. Without a manifest, scans stay full.

## Live files the integrator edits (nothing else)
1. workers/scanners/semgrep/Dockerfile: `COPY --chmod=0755 targets.sh /usr/local/bin/targets.sh` and replace ENTRYPOINT with
   `ENTRYPOINT ["/usr/local/bin/targets.sh"]` (the build context must contain targets.sh; adjust the build command or COPY
   path accordingly). Bump the image label version/tag so `rulesOrScannerChanged` detects the change.
2. workers/audit-worker/src/runner.ts (`ModuleRunContext`): add optional
   `incremental?: { previousFindings: NormalizedFinding[] | null; previousManifest: SnapshotFileEntry[] | null; manifest: SnapshotFileEntry[] | null; forceFull: boolean; rulesFingerprint: string }`
   (new fields, additive; absent means full).
3. workers/audit-worker/src/runners/appsec.ts (runAppSec), after the image check and before the container run:
   - `const mode = decideScanMode({ moduleId: '01', hasPreviousAssessedRun: !!inc?.previousFindings, hasBothManifests: !!(inc?.previousManifest && inc.manifest), rulesOrScannerChanged: <rules dir hash or scanner version differs from previous run summary>, forceFull: !!inc?.forceFull })`.
   - If incremental: `planChangedFiles(prevManifest, manifest)`; when `mode === 'targeted'`: `prepareTargets(jobDir, plan.toScan)`,
     add `{ host: prepared.hostDir, container: prepared.containerDir }` to `extraMounts`; if `prepared.count === 0` skip the
     container and use an empty fresh list. After the run read `/out/targets-summary.txt`; if `requested != scanned`, throw
     `ModuleError('tool', ...)`. Missing summary is also an error.
   - After adapter parse: map previous findings to `{ filePath: f.file ?? null, line, ruleId }` and call
     `mergeIncrementalFindings(previous, fresh, plan.changedOrRemoved)`, then post the merged list (the findings
     endpoint is idempotent per audit; carried-over findings are re-posted with the same fingerprints).
   - Add to `summary`: `scanMode`, `scanModeReason`, `filesRescanned`, `filesCarriedOver` (= plan.unchangedCount).
   - Everything else in appsec.ts (privacy: drop `raw`, no field logging) is unchanged.
4. Run-spec / plan builder (audit plan builder in apps/api audits service, or the audit-run job where the run spec is
   built): add an `incremental` flag per module in the run spec (default false; true only when
   `supportsIncremental(moduleId)`), and a `forceFull` field exposed as an optional request flag "Run a full scan".
5. Open item (not built here, needs the API owner d3 or the audits owner): a way for the worker to get the PREVIOUS
   audit's module 01 findings and both snapshot manifests, for example an internal token-scoped (scope 'audit') endpoint
   `GET /v1/internal/audits/:id/incremental-base?moduleId=01` returning { previousAuditId, findings (ruleId, file, line,
   plus the NormalizedFinding fields the API stores), previousManifestKey, manifestKey, rulesFingerprint }. Until it exists,
   `ctx.incremental` stays undefined and module 01 runs fully (safe default). Previous findings must come from a
   completed, successfully assessed run of the same project; findings with a suppression/accepted_risk status must be
   re-created as plain findings (suppressions are applied afterwards by the finish hook).

## Other
- env, npm deps, queues, scopes, menu, CI: none. `zod` and `vitest` are already dependencies of audit-worker.
- IMPLEMENTED_MODULES/MODULE_CHECKS: no change. Only 01 listed in INCREMENTAL_MODULES.
- Live files read and relied on: workers/audit-worker/src/runners/appsec.ts, runner.ts, sandbox/container.ts (buildScannerArgs
  extraMounts are read-only, `command` limited to 16 args so a file list is used instead), workers/scanners/semgrep/Dockerfile,
  adapter.ts (paths are relativised and `/scan` prefix stripped; absolute `/scan/<rel>` targets rely on that),
  packages/shared/src/finding.ts.
- Known risk to verify with the real-run procedure: Semgrep ignore handling for explicitly named files, and `/bin/sh` in the image.
