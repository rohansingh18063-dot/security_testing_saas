# scanners + accuracy-harness test run
Commands: `pnpm exec tsc --noEmit` and `pnpm exec vitest run` in workers/scanners; `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm exec vitest run` in tools/accuracy-harness.
Results: scanners typecheck pass, 38/38 tests (4 files); harness typecheck pass, 49/49 tests (4 files). Docker not used.
Fixes (tests only, no adapter change): 8 strict-index typecheck errors in gitleaks/trivy adapter tests and 4 in run-normalize.test.ts (added `!`); run-normalize.test.ts trivy "malformed output" test was wrong: adapters deliberately throw on non-JSON / non-object output (documented by trivy adapter tests), so the test now expects '' and '{}' -> no findings and 'null'/'not json' -> throws /trivy/.
Remaining: none. Real-scanner adapter mismatches pending Docker agents.
