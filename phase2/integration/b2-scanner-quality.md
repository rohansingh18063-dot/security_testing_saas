# b2-scanner-quality: integration notes

Staged under `phase2/` (copy to the same path in the live repo):

- `workers/scanners/quality/` : Dockerfile, tools.package.json, scan.sh, metrics.mjs, assemble.mjs, depcruise.config.cjs, metrics.test.mjs, samples/quality.json, samples/architecture.json
- `workers/scanners/src/quality-adapter.ts` (+ `.test.ts`), `workers/scanners/src/architecture-parse.ts` (+ `.test.ts`)

## 1. `workers/scanners/src/index.ts` (live file, edit by the integrator)

Add imports and exports, and register the adapter:

```ts
import { qualityAdapter } from './quality-adapter.js';

export {
  qualityAdapter,
  parseQualityDocument,
  QUALITY_SCANNER_NAME,
  QUALITY_SCANNER_VERSION,
  LARGE_FILE_LINES,
  COMPLEX_FUNCTION_SCORE,
} from './quality-adapter.js';
export type { QualityDocument, QualityMetrics, QualityParseResult } from './quality-adapter.js';
export { parseArchitecture, ARCH_MAX_NODES, ARCH_MAX_EDGES, FOLDER_DEPTH } from './architecture-parse.js';
export type {
  ArchNode, ArchEdge, ArchGraphPart, ArchDiagram, ParsedArchitecture, ParseArchitectureOptions,
} from './architecture-parse.js';

// inside `adapters`:
  [qualityAdapter.name]: qualityAdapter,   // name 'quality', moduleId '09'
```

Nothing else changes in `workers/scanners`: `tsconfig.json` already includes `src/**/*.ts`; `metrics.test.mjs` is plain ESM picked up by vitest's default include and is not type-checked. `typescript` is already a devDependency of `@audit/scanners` (metrics.test.mjs imports metrics.mjs, which imports `typescript`).

## 2. How the runner (b3) uses it

- Image: build from `workers/scanners/quality` as `audit-scanner-quality:local` (add to `scripts/build-scanner-images.*`; label `org.audit.scanner.name=quality`). The build needs network (npm install of dependency-cruiser 16.8.0, madge 8.0.0, typescript 5.6.3, all pinned in `tools.package.json`); the scan does not.
- Run like the other scanners: `--network none --read-only --tmpfs /tmp:size=256m --cap-drop ALL --security-opt no-new-privileges --cpus 1 --memory 1g --pids-limit 128`, `-v <workspace>:/scan:ro -v <outdir>:/out`. `/out` must be writable by uid 65532. No arguments, default entrypoint.
- Outputs read by the worker: `/out/quality.json` (module 09) and `/out/architecture.json` (module 10). Other files in `/out` (`metrics.json`, `depcruise.json`, `madge-*.json`) are raw and can be ignored or deleted with the scan directory.
- Module 09: `qualityAdapter.parse(qualityJson, { targetRoot: '/scan' })` gives the findings. `parseQualityDocument(...)` gives `{ assessment: { metrics, cycles }, metrics, truncated }`: POST `metrics` (CodeQualityDto.metrics shape; add `auditId`) to `/v1/internal/audits/:id/quality`. Outcome rules for the checks: `quality_metrics` is passed/failed-as-ran only when `assessment.metrics` is true, otherwise `not_assessed` (reason: the metrics step failed); `quality_circular_deps` only when `assessment.cycles` is true. Never turn a failed tool into "no issues".
- Module 10: `parseArchitecture(architectureJson, { targetRoot: '/scan' })` returns `{ assessed, folders, modules, system }`, each `{ diagram, nodes, edges, truncated }` already capped at 2000 nodes / 10000 edges. When `assessed` is false the `arch_graph` check is `not_assessed`. Add `auditId` and map to ArchitectureIngestRequestSchema (node `id` is the node_key). `truncated` must be stored and shown.
- Local types in `architecture-parse.ts` (ArchNode, ArchEdge) are structurally identical to `ArchitectureNodeDto` / `ArchitectureEdgeDto` from contract 4; if b's shared file differs after integration, fix the local types (type-check will show it).

## 3. Behaviour the other parts must know

- Findings: ruleIds `quality.circular-dependency` (low), `quality.large-file` (info, > 1000 lines), `quality.complex-function` (low, estimated complexity > 25). Confidence always `likely`, titles fixed, no cwe, no evidence/snippet. Orphan modules are metrics only, never findings.
- Only JavaScript/TypeScript (`.ts .tsx .js .jsx .mjs .cjs .mts .cts`) is parsed for complexity and imports. Python, Go, Java etc. only get line counts. Architecture diagrams therefore cover JS/TS only; the UI should say so.
- Confirmed edges: resolved by dependency-cruiser. Import line comes from metrics.mjs (dependency-cruiser does not report import lines, as far as I know); `line` is null when no match. Unresolved imports, Node built-ins and dynamic non-literal imports are not drawn.
- Inferred edges exist only in the `folders` diagram (sibling folders named like controllers/routes -> services -> repositories/models/db with no real import between them), `kind: 'inferred'`, `evidence: 'inferred'`, with a note. Disable with `{ inferLayers: false }`.
- `system` diagram = top-level folders plus the npm packages they import (nodes `ext:<package>`, kind 'external'; max 300 packages).
- Cycles come from dependency-cruiser when it ran; madge's list is used only if dependency-cruiser failed (the two decompose loops differently, so they are never merged).

## 4. Assumptions I could not verify (confirm on first build; all also noted in the files)

- Base image tag `node:20.18.1-alpine3.20`, tool versions and `depcruise` / `madge` CLI flags (`--config`, `--ts-config`, `--output-type json`, `--json`, `--circular`, `--orphans`, `--extensions`, `--exclude`, `--no-spinner`) are from memory. Digest pinning is a TODO after the first pull, and a `package-lock.json` should be generated and committed so the Dockerfile can use `npm ci`.
- dependency-cruiser default is assumed to be "no cache"; a cache would write to the read-only `/scan`.
- Hostile-repo check to run once: put a `.madgerc` (with a `webpackConfig`) and a `.dependency-cruiser.js` that writes a marker file into a fixture; confirm neither is loaded (madge runs from an empty cwd and empty HOME; depcruise gets `--config` explicitly).
- Violation `cycle` entries are handled both as `{ name }` objects and plain strings because the format changed between depcruise versions.

## 5. No changes needed to

env vars, npm dependencies of any workspace package (the pinned tools live only inside the image), migrations, worker-token scopes, web menu, CI, IMPLEMENTED_MODULES / MODULE_CHECKS (those belong to b3/b4/b5). CI may later build the image like the other scanner images.

## 6. Live files read and relied on

`workers/scanners/src/index.ts`, `src/paths.ts` (toRelativePath, parseJsonInput), `trivy/src/config-adapter.ts` (adapter pattern), `trivy/Dockerfile`, `trivy/scan.sh`, `gitleaks/Dockerfile`, `trivy/src/config-adapter.test.ts`, `workers/scanners/package.json`, `tsconfig.json`, `packages/shared/src/finding.ts` (NormalizedFinding, ScannerAdapter, AdapterContext), `pnpm-workspace.yaml`, `docs/test-run/CONTRACT-CHANGES.md` (no impact).
