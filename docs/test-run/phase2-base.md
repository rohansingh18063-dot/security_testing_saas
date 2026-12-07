# Phase 2 base: install and build

- `pnpm install` (root, with install lock, released): OK, 10 workspace projects, +108 packages, no pin changes needed.
- tests/tenant-isolation and tests/ingestion-corpus: `pnpm install --ignore-workspace --frozen-lockfile` -> deps present; only message was "Ignored build scripts: esbuild" (harmless, esbuild binaries come via optional deps).
- @audit/shared: build OK (dist/index.js/cjs/d.ts/d.cts), typecheck clean, vitest 633/633 (32 files).
- @audit/detector: build OK, typecheck clean, vitest 27/27 (2 files). Combined 660 tests (previous 467 baseline, no regression).

## Fix
- packages/shared/src/db-schema-api.test.ts ("buildErMermaid hostile labels > contains no repo text outside quoted labels"): test was wrong, it scanned the whole output although sanitised label text legitimately sits inside quoted labels ("click x href javascript alert 1 - 1 columns"). Test now strips quoted labels before the not.toContain checks (still asserts nothing outside labels; structure test assertOnlyAllowedLines unchanged and passing). No source change, no contract change.
