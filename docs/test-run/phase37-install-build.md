# Phase 3-7 install and build base

- `pnpm install` (repo root, lock taken and released): "Already up to date", 13 workspace projects, no resolution errors, no pin changes. tests/tenant-isolation and tests/ingestion-corpus package.json unchanged (not workspace members), their node_modules already present, no install needed.
- shared: `pnpm build` OK (dist built, d.ts 462 KB), `tsc --noEmit` clean, vitest 32 files / 634 tests pass (baseline 633, +1).
- detector: `pnpm build` OK, vitest 2 files / 27 tests pass (baseline 27).
- workers live-runner / sandbox-runner: no "build" script (pnpm -r build is a no-op for them). Typecheck: live-runner clean; sandbox-runner `tsc --noEmit` fails with 69 errors (TS2835 extensionless relative imports under nodenext in src/*.ts, e.g. src/api-client.ts(2,33) './run-plan', plus TS7006 implicit any in tests that follow from the unresolved imports). Not fixed (not my files). Fix: add .js extensions to relative imports, or match how ingest-sandbox is set up.
- Staged phase37/packages/shared/src is only an overlay; shared in the live repo already contained the merged files (95 files). Only diff vs staging: crypto-keys.ts uses './llm.js' live (correct).
