# Integration log: docs and CI

## Changed
- `.github/workflows/ci.yml`:
  - New job `semgrep-rules` (name kept stable): builds `audit-scanner-semgrep:local` and runs `scripts/test-semgrep-rules.sh`. Runs on manual dispatch with the new input `run_semgrep_rules`, or when a push or pull request touches `rules/`, `workers/scanners/semgrep/` or the two test scripts (a git diff gate in the first step; otherwise the later steps are skipped and the job still succeeds). Docker only, no pnpm. Not meant to be a required check until the first real run confirms the `semgrep --test` form.
  - `tenant-isolation` job: migration step renamed to "Apply migrations 0001-0014"; added a verification step (14 rows in `schema_migrations`, first 0001, last 0014) and a second migrate run that must change nothing. Test selection needed no change: `tests/tenant-isolation/vitest.config.ts` includes `*.test.ts`, so findings-catalog, findings-lifecycle, coverage-scores and reports-retention are picked up. `db/migrate.ts` already applies every migration in numeric order.
  - `check` job: comment only. It already builds `@audit/shared` and `@audit/detector` first and runs `pnpm -r --if-present run test`; the wave added no new workspace package, so no extra test step exists.
  - Every existing job kept unchanged.
- `.github/workflows/dogfood.yml`: verified env names against `apps/api/src/config/env.schema.ts` and `.env.example` (REPORT_URL_SECRET, MFA_ENCRYPTION_KEY, SCANNER_IMAGE_SEMGREP, RULES_DIR all match); replaced the comment only.
- `docs/decisions/D-2026-21` to `D-2026-26` created (findings engine; coverage and scores; reports and signed links; source retention and deletion; MFA and session idle; AppSec and infra modules), status "Proposed - owner to confirm".
- `docs/sprints-6-12-status.md` created (one section per sprint, first-run order, cross-wave open items).
- `docs/known-unknowns.md`: appended "Sprints 6-12 additions" (database, shared, API, scanners and worker, Semgrep rules, web, CI and dogfood).
- `docs/HANDOFF.md`: table rows for Sprints 6-12, next step = owner's go-ahead for the first install and test run with the command order, decisions D-2026-05..26, open items, acceptance document links (g5 optional item).
- `docs/14-phase1-solo-build-plan.md`: one note under section 4 only.
- `README.md`: status line, repo layout (api modules, web pages, `rules/semgrep`, `tests/`, `infra/`, new scripts, `docs/integration`).
- `docs/integration/README.md` created.

## Conflicts and choices
- c1/c2/c6 disagree on how `semgrep --test` pairs rules and tests; the existing script uses `--test --config /rules /rules/tests`. Kept as is and marked unverified in the CI job comment and known unknowns.
- g1 says the MFA key is optional in dev and required in production; the env schema matches and the dogfood workflow generates a valid key anyway (harmless).
- The `semgrep-rules` job is gated by a diff rather than workflow `paths:` filters, because path filters on the whole workflow would skip the other jobs, which must always run.

## Not done or still open
- The tests and scripts named in the notes were not run; no CI run exists.
- c1 asks for `rules/semgrep/tests/**` in the eslint ignores and `.prettierignore`, and for no tsconfig to include the test files. Those files are not owned by this integrator; not edited. `.prettierignore` currently lists only `fixtures/`, `node_modules/`, `dist/`, `.next/`, `coverage/`, `pnpm-lock.yaml`.
- Deletion worker (consumer of DELETION_QUEUE) does not exist on disk; documented in D-2026-24 and the status file, not invented.
- `apps/api/db/README.md` still has stale lines about `auth_get_session` being read-only (g3); not owned.
- `starter.yml` duplicates `audit-py-flask-debug-enabled` and `js-jwt-hardcoded-secret`; to be removed after the rules pass (c1, c2).
- The CI verification step hard-codes 14 migrations; update when 0015 exists.
- `docs/phase1-acceptance.md` rows B2, B3, B12 and C (g5) were not re-checked against the code by this integrator.
