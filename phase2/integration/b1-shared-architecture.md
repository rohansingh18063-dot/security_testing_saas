# b1-shared-architecture (workstream B, shared contract)

## Staged files
- packages/shared/src/architecture-api.ts
- packages/shared/src/architecture-api.test.ts (written, not run)
- packages/shared/src/checks-phase2.ts (B part; exports `MODULE_CHECKS_PHASE2_B`)

NOTE: workstream C stages its own entries as `checks-phase2-c.ts` (exports `MODULE_CHECKS_PHASE2_C`, modules 03 and 04), so there is no path clash: copy both files and spread both objects into MODULE_CHECKS.

## Shared barrel (packages/shared/src/index.ts) add
    export * from './architecture-api.js';
    export * from './checks-phase2.js';
Exported names (no clashes found with the current barrel): ArchitectureEdgeDto, ArchitectureNodeDto, ArchitectureGraphDto,
ArchitectureDiagramKind, ArchitectureNodeKind, ArchitectureEdgeKind, ArchitectureEvidence, CodeQualityDto,
ArchitectureDiagramKindSchema, ArchitectureNodeSchema, ArchitectureEdgeSchema, ArchitectureIngestRequestSchema/Type,
QualityIngestRequestSchema/Type, buildMermaid, BuildMermaidOptions, sanitizeMermaidLabel, DEFAULT_MERMAID_MAX_NODES,
MAX_ARCH_NODES_PER_DIAGRAM (2000), MAX_ARCH_EDGES_PER_DIAGRAM (10000), MAX_QUALITY_LIST_ITEMS (500), MODULE_CHECKS_PHASE2_B.

## checks.ts (live) change
After the merge, in checks.ts: `import { MODULE_CHECKS_PHASE2_B } from './checks-phase2.js'` and spread it into MODULE_CHECKS
(`...MODULE_CHECKS_PHASE2_B`). Caution: checks-phase2.ts imports the TYPE `ModulePlannedCheck` from checks.ts, so the spread creates a
runtime import cycle only if checks.ts imports the value while checks-phase2.ts imports non-type things from it; today it is `import type`
only, so it is safe. Alternative that avoids any doubt: move the entries inline into MODULE_CHECKS.
- IMPLEMENTED_MODULES (modules.ts): add '09', '10' (together with '03','04' from C) only once runners are registered.
- MODULE_CHECKS added: 09 -> quality_circular_deps (optional), quality_metrics (mandatory); 10 -> arch_graph (mandatory).

## Rules other workstreams rely on
- ArchitectureIngestRequestSchema body: `{ moduleId:'10', scanner, scannerVersion, diagrams:[{ diagram:'folders'|'modules'|'system', nodes, edges, truncated }] }`
  (at most one entry per diagram kind; caps 2000 nodes / 10000 edges per diagram; edge endpoints must be node ids of the same diagram;
  `confirmed` edges require file+line; file paths relative, no `..`). b5 maps node `id` to column `node_key`, edge from/to to from_key/to_key.
- QualityIngestRequestSchema body: `{ moduleId:'09', scanner, scannerVersion, metrics:{ filesAnalysed, largeFiles, complexFunctions, circularDependencies, orphanModules }, truncated }`
  (lists capped at 500 / cycles 200 of 2..50 files / orphans 1000; `duplicateBlocks` is rejected on purpose).
- A confirmed edge whose kind is 'inferred' is still drawn dashed (evidence must be 'confirmed' AND kind != 'inferred' for a solid arrow).
- buildMermaid: ids generated n1.. in sorted node-id order; labels allow-listed (letters, digits, space, . _ / @ -) after NFKC; edge text is a fixed
  enum; a truncation note node plus a `%%` comment is added when nodes were omitted or `graph.truncated`. Output is for the safe Mermaid renderer
  (b6) which should still use Mermaid `securityLevel: 'strict'`; the sanitiser is defence in depth, not a replacement.
- Mermaid `securityLevel` and any renderer config are b6's job, not enforced here.

## Env vars, npm dependencies, runners, tokens, web links, CI, main.ts, routes
None in this part. (zod is already a dependency of packages/shared.)

## Live files read and relied on
packages/shared/src/checks.ts (ModulePlannedCheck shape, MODULE_CHECKS), packages/shared/src/index.ts (barrel), packages/shared/src/deps-api.ts
(RelPathSchema / strict-zod pattern, copied locally rather than imported because it is not exported), packages/shared/src/deps-api.test.ts (test style).
Unverified: zod major version; the code uses only `z.object().strict()`, `refine`, `superRefine` with `ctx.addIssue({ code: 'custom', message })`, valid in zod 3 and 4.
