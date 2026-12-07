# Phase 3-7 workers test (key: workers)

## Commands
`pnpm exec tsc --noEmit` and `pnpm exec vitest run` in each of workers/audit-worker, sandbox-runner, live-runner, scanners, ingest-worker, ingest-sandbox, tools/ai-metrics, tools/accuracy-harness.

## Results (final)
| package | typecheck | tests |
|---|---|---|
| audit-worker | clean (was 8 errors) | 878 pass + 4 skipped (50 files, incl. new symbols-wasm test); baseline 430 |
| sandbox-runner | clean (was 69 errors) | 59 pass |
| live-runner | clean | 27 pass |
| scanners | clean | 133 (baseline 133) |
| accuracy-harness | clean | 51 (baseline 51) |
| ai-metrics | clean | 9 |
| ingest-worker | clean | 17 (baseline 10) |
| ingest-sandbox | clean | 154 (baseline 154) |
Injection corpus through the context builder: 174 tests pass. Real web-tree-sitter 0.25.10 + tree-sitter-wasms 0.1.13 (js/ts/tsx/python) load and parse: 3 new tests pass.
One flaky 5 s timeout seen once under load in a Phase 2 file (src/runners/db/collect.test.ts), passes on rerun (3 full runs: 0, 0, 1 flake).

## Fixes
- sandbox-runner: relative imports lacked .js (TS2835), `ioredis` default import not constructable (now `{ Redis }`), noUncheckedIndexedAccess errors in parsers/junit.ts, escape/harness.ts, two tests. Test fix: config-and-parity Dockerfile check matched comments; now asserts no COPY/ADD of probes into the run target.
- audit-worker prompt-assembler: contextRefs were `{file,startLine,endLine,snippetHash}`, which the strict shared ContextRefSchema rejects; now `{kind:'file_range', id:'file:start-end', sha256}` (test updated).
- audit-worker context-builder: a trailing newline created a phantom empty last line in slices; removed.
- live-container: host `10.0.0.1` (IP literal) was accepted; now refused (IP literals / numeric TLD).
- live-session: heartbeat could abort before execute() attached its listener, hanging forever; now checks signal.aborted before execute.
- runners/breadth/language-detect.ts and t2/test-audit/inventory.ts: limit param types widened from literal consts to number (tests passed custom limits).
- audit-run.test: module 02 now has a runner, fallback test uses module 16.
- audit-worker package.json: added pins web-tree-sitter 0.25.10, tree-sitter-wasms 0.1.13 (install lock taken and released; pnpm-lock updated).

## Remaining / for owner
- Tree-sitter parser is not wired into the production ai-triage job (no wasmDir config); fails soft to line windows. Wire it if wanted.
- Docker-image-based live tools and Mode B were not run (no images built, no external calls).
