# D-2026-07: How the shared package is built and consumed

Status: Proposed - owner to confirm

```
Decision ID: D-2026-07
Date: 2026-11-30
Decision:
  1. @audit/shared (packages/shared) is built with tsup into dual ESM + CJS output in dist/,
     with generated type declarations. package.json "exports" points at dist (import -> ESM,
     require -> CJS, types -> .d.ts). Consumers run `pnpm --filter @audit/shared build` first.
  2. The accuracy tool (tools/accuracy-harness) runs through tsx during development, so it can
     import TypeScript directly without its own bundling step.
  3. apps/api stays CommonJS (NestJS default; module: commonjs in tsconfig). It loads the shared
     package through the CJS entry. apps/web (Next.js) uses the ESM entry through its bundler.
Why this was needed:
  - Sprint 0 left the shared package exporting raw src/*.ts with "type": "module". A plain
    Node process (the API, the accuracy tool) cannot load that: Node does not run .ts files, and
    a CommonJS app cannot require an ES module package as-is. This was found by reading the
    files; it has not been reproduced by running anything.
Options considered:
  - A. tsup build for the shared package + tsx for the accuracy tool (chosen). Small config,
    one build output that both module systems can read.
  - B. Only tsx everywhere: works for tools, but the compiled API (node dist/main.js) would
    still need shared code as JavaScript. Rejected for the API.
  - C. TypeScript project references (tsc -b): official approach, but more config per package
    and still needs a module-format decision. Possible later if tsup becomes a burden.
  - D. Convert the API to ESM: removes the dual build but fights NestJS defaults and Jest;
    more churn than the problem is worth in Sprint 1.
  - E. Copy shared code into each app: rejected, the types would drift.
Evidence (links to docs/spikes/reports):
  - packages/shared/package.json, packages/shared/tsup.config.ts, apps/api/tsconfig.json
  - docs/decisions/D-2026-01-stack.md (one language across web, API and workers)
  - Build and import test: none yet. Nothing has been run (see docs/sprint-1-status.md).
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - Build order matters: shared must be built before api, web, scanners and accuracy-harness
    typecheck or run. CI must run the shared build first (check .github/workflows/ci.yml).
  - Dev loop: a watch build for shared (tsup --watch) is needed when editing shared types.
  - Dual packages can load twice (once as ESM, once as CJS) if a process mixes both. Do not rely
    on instanceof or module-level singletons across the boundary; zod schemas are plain data so
    this is acceptable.
  - tsup and tsx versions are unverified pins (docs/known-unknowns.md).
  - If the API ever moves to ESM, revisit this record and drop the CJS output.
Review date: 2027-01-15
```
