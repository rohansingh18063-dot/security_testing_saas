# c6 AppSec rule-quality tooling: integration notes

Files: scripts/test-semgrep-rules.sh|.ps1, scripts/accuracy-appsec.sh|.ps1, tools/accuracy-harness/src/run-normalize.ts (comment) and run-normalize.test.ts (semgrep tests), docs/accuracy/README.md (section), docs/rules-authoring.md.

- Shared files to re-export: none.
- Nest modules, env vars, worker registrations, web links, IMPLEMENTED_MODULES: none.
- npm dependencies: none new. `run-normalize.ts` already needs `@audit/scanners` as a workspace dependency of tools/accuracy-harness (already required for trivy); `semgrepAdapter` is already registered there.
- Needs from other parts: rules/semgrep/tests/ must exist (rule test files by the rules workstreams); until then test-semgrep-rules exits 2 with a clear message.
- CI job to add (`.github/workflows/*`), name `semgrep-rules`: build the image (`scripts/build-scanner-images.sh`, or `docker build workers/scanners/semgrep -t audit-scanner-semgrep:local`), then run `scripts/test-semgrep-rules.sh`. Needs docker only. Optionally a later step runs `scripts/accuracy-appsec.sh` with `pnpm install` and `pnpm -r build` first; it exits non-zero only on run failures, the gate result is in the report (harness exit code per fixture).
- Uncertain: exact `semgrep --test` CLI form for semgrep 1.95.0 (see script header); the first CI run confirms it.
