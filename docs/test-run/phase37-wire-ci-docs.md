# Phase 3-7 wire: CI, semgrep scripts, decision records and docs (key ci-docs)

Nothing was installed or run (no docker, no pnpm, no semgrep). Checked only: `bash -n scripts/test-semgrep-rules.sh`, and ci.yml parses as YAML (9 jobs).

## Changes
- `.github/workflows/ci.yml`: FEATURE_* guard step in `check` (fails if any FEATURE_*, SANDBOX_WORKER_ENABLED or MONITORING_ENABLED is set); tenant-isolation comments updated to 0001-0034 and the contiguity step now also requires at least 34 files; new jobs `phase37-packages` (sandbox-runner, live-runner, ai-metrics typecheck+test; fix-templates.spec.ts via jest) and `ai-injection-corpus` (audit-worker vitest on src/ai, src/jobs/verify-fix.test.ts, src/runners/breadth); `semgrep-rules` step name and comment updated (its path gate already matches `rules/`); manual `scanner-image-build` job gains a step building audit-sandbox-run (target run, repo-root context) and the four audit-live-* images, build only. Every existing job kept. No FEATURE_* set anywhere.
- `scripts/test-semgrep-rules.sh` and `.ps1`: after the two existing suites, each of auth, errors, reliability, ai-security, test-audit, breadth/java, breadth/go gets `semgrep --validate` then `semgrep --test` (config = the folder, tests = its tests folder). Missing folder = exit 2. rules/fix-templates has no semgrep tests (JSON data, covered by the jest spec).
- `docs/decisions/D-2026-33..45` (13 records, status "Proposed - owner to confirm"), `docs/OWNER-DECISIONS.md` Part 5 (5a none, 5b five, 5c eight), `docs/known-unknowns.md` (new section), `docs/phase37/README.md`, root `README.md` (layout, migrations 0001-0034, Phases 3-7 section).

## Choices where notes conflict or are unclear
- Semgrep per-folder suites use config=`rules/<f>`, tests=`rules/<f>/tests`; the root suite (`--config /rules /rules/tests`) now also loads the new rule folders as config. If semgrep rejects any new rule, the root suite fails too (plan C16): run the per-folder `--validate` first and fix or drop the rule, never loosen the test.
- audit-worker vitest "required" is done as an always-running job with a stable name (`ai-injection-corpus`) rather than a path filter, so it can be marked a required check. Making it required is a GitHub setting the owner must apply.
- Plan 1.4.17 also lists RLS-matrix additions for the new tables and "tools/ai-metrics beside accuracy-harness"; the RLS test additions belong to the tenant-isolation owner, ai-metrics is covered by `phase37-packages`.
- Decision records state the 168-hour support-access limit from the shared schema (as the owner was told), not from a note.

## Open items
- The semgrep invocation form `--test --config <dir> <tests>` was verified for 1.95.0 only for rules/semgrep; the per-folder form is untested.
- `pnpm --filter @audit/api exec jest --runInBand fix-templates` and the vitest paths in the new jobs are unverified; adjust after the first run.
- `docs/HANDOFF.md` not edited (final agent). Root README status banner ("nothing has been installed") is older than this change and was left alone.
- `apps/web/src/app/performance/page.tsx.phase37` still needs a hand merge (see phase37-m1-copy.md).
