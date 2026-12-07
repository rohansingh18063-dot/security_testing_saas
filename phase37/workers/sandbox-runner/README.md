# @audit/sandbox-runner (Mode B)

> **NOT APPROVED to run customer code until gate G4 passes.** Disabled by default. See `docs/sandbox-gate-G4.md`.

Trusted host process. Consumes queue `sandbox-run`, claims a run from the API (which re-checks the gate), streams the
snapshot tarball into a hardened, network-less, ephemeral container, collects one JSON result, parses JUnit / pytest-junit /
lcov on the host, redacts output, and posts a bounded summary back.

It refuses to start unless `FEATURE_MODE_B_ENABLED=true`, `SANDBOX_WORKER_ENABLED=true` and `SANDBOX_G4_REPORT_REF` are set.

Files: `config.ts` (fail-closed start), `policy.ts` (limits, env allowlist, argv linter), `docker-args.ts` (single argv
builder, shared with the escape suite), `runtimes/` (gvisor/docker/firecracker placeholder), `run-plan.ts` (one run),
`parsers/` (junit, lcov), `redact.ts`, `supervisor-output.ts` (untrusted-output schema), `escape/` (pen-test harness).

Tests are written, not run (build-only phase). First run, after install: `pnpm --filter @audit/sandbox-runner test`.
