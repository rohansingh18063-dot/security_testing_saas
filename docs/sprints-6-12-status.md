# Sprints 6-12 status

Date: 2026-12-01. Scope: docs/14-phase1-solo-build-plan.md, Sprints 6 to 12, built TOGETHER as one parallel wave (32 agents in 7 workstreams: build, then integrate, then review).

**Honest summary: Sprints 6-12 code, SQL, rules, scripts, workflows and tests are written. Nothing has been run.** No install, no build, no typecheck, no migration, no test, no container, no CI run. Every "built" below means "files exist", not "works". Because the parts were written in parallel against shared contracts, expect interface mismatches on the first run. The integration notes are in `docs/integration/` (one file per agent, plus `INTEGRATION-LOG-*.md` from the integrators; see `docs/integration/README.md`). Confirm each path exists when you start testing.

Shared contracts of the wave: migrations 0010 findings, 0011 check results and scores, 0012 reports and retention, 0013 MFA, 0014 session idle; audit finish hooks in `apps/api/src/audits/finish-hooks` (findings promotion order 10, checks and scores order 20); the `findings`, `finding_occurrences`, `finding_events`, `check_results`, `score_summaries`, `reports`, `source_deletions` tables.

Honesty rules for this wave: (1) a check that did not run is "not assessed", never "passed" (D-2026-22); (2) "verified resolved" exists only with evidence from a later complete audit; nobody can set it by hand (D-2026-21); (3) reports cannot be built without "Modules not assessed" and "Limitations and assumptions" (D-2026-23); (4) a score is hidden below 80 percent coverage and shows "Partial assessment"; (5) the product never says "secure". IMPLEMENTED_MODULES is now ['06', '05', '01', '13'].

Decision records D-2026-21 to D-2026-26 are proposals; the owner has not confirmed them.

## Sprint 6: Findings engine

Done when (docs/14): "Findings list + detail pages live; lifecycle rules covered by tests."

- [ ] Fingerprint without line numbers, severity rubric with listed unavailable signals, standards tags, lifecycle table (built, not verified)
  Files: packages/shared/src/severity.ts, fingerprint.ts, standards.ts, finding-lifecycle.ts, findings-engine-api.ts (+ tests)
- [ ] Migration 0010 with guard triggers for status transitions and evidence
  Files: apps/api/db/migrations/0010_findings_engine.sql, apps/api/db/README.md
- [ ] Promotion on audit finish through finish hooks (order 10), list, detail, actions, bulk acknowledge, CSV export
  Files: apps/api/src/findings/ (findings-engine.module.ts, findings-promotion.hook.ts, promotion.service.ts, findings.controller.ts, findings.service.ts, findings.mapper.ts, findings-csv.ts and specs), apps/api/src/audits/finish-hooks/, apps/api/src/audits/internal/audit-internal.service.ts
- [ ] Findings list and detail pages (filters, saved views, justification dialogs, timeline, "Verified resolved" only with a verified event)
  Files: apps/web/src/app/findings/page.tsx, findings/[id]/page.tsx, apps/web/src/components/findings/ (+ tests)
- [ ] Tenant-isolation tests for the three new tables and the lifecycle
  Files: tests/tenant-isolation/findings-catalog.test.ts, findings-lifecycle.test.ts, setup/findings-seed.ts, matrix rows
- [ ] Decision record: docs/decisions/D-2026-21-findings-engine.md

Verified by running? No.

Known gaps: resolution trusts `audit_modules.status = 'completed'` even if part of the scope was skipped; EPSS, KEV and reachability have no data source; accepted-risk expiry is applied at the next promotion, not on read; the test lists of legal and illegal transitions assume `reopened -> acknowledged` and similar are legal; whether `now()` as transaction start makes the same-transaction evidence check work is unverified.

## Sprint 7: Coverage model

Done when (docs/14): "Property tests: a skipped mandatory check always caps the score; Overview + Coverage pages live."

- [ ] Planned-check registry, score formula 1.0.0, 80 percent display threshold, overall cap, readiness wording (built, not verified)
  Files: packages/shared/src/checks.ts, scores.ts, overview-api.ts, coverage.ts (+ tests, seeded-generator property tests)
- [ ] Migration 0011 (`check_results` with five states, `score_summaries`, append-only)
  Files: apps/api/db/migrations/0011_check_results_scores.sql
- [ ] Checks and scores finish hook (order 20) and routes /v1/overview, /v1/audits/:id/coverage, /v1/audits/:id/scores, /v1/projects/:id/overview
  Files: apps/api/src/overview/
- [ ] Overview (replaces `/`), Coverage and Risk and trends pages; sidebar links under Overview
  Files: apps/web/src/app/page.tsx, coverage/page.tsx, risk-trends/page.tsx, apps/web/src/components/overview/ (+ tests), Sidebar.tsx, ModuleTheme.ts
- [ ] Tenant-isolation tests for `check_results` and `score_summaries`
  Files: tests/tenant-isolation/coverage-scores.test.ts
- [ ] Decision record: docs/decisions/D-2026-22-coverage-and-scores.md

Verified by running? No.

Known gaps: the property tests use a seeded generator, not fast-check; the 80 percent threshold, weights and criticality values are provisional; overview trend counts findings reported per audit; chart palette not checked against the mockups or the dataviz validator; a score summary is skipped when an audit has zero check results.

## Sprint 8: AppSec static (module 01) and accuracy harness

Done when (docs/14): "First precision/recall baseline report recorded."

- [ ] 12 own JS/TS Semgrep rules and 9 own Python rules, one per file, each with annotated test files
  Files: rules/semgrep/js-ts/*.yml, rules/semgrep/python/*.yml, rules/semgrep/tests/, rules/semgrep/README.md
- [ ] AppSec runner (module 01), registered; image label for the Semgrep version
  Files: workers/audit-worker/src/runners/appsec.ts, appsec/language-scan.ts, appsec.test.ts, runners/index.ts, workers/scanners/semgrep/Dockerfile
- [ ] `/v1/security/appsec` API and AppSec page grouped by OWASP Top 10 2021
  Files: packages/shared/src/security-modules-api.ts, apps/api/src/security-modules/, apps/web/src/app/security/appsec/page.tsx, apps/web/src/components/security/modules/
- [ ] Rule tests and accuracy scripts; CI job `semgrep-rules`
  Files: scripts/test-semgrep-rules.sh/.ps1, scripts/accuracy-appsec.sh/.ps1, tools/accuracy-harness/src/run-normalize.ts and test, docs/accuracy/README.md, docs/rules-authoring.md, .github/workflows/ci.yml
- [ ] Baseline precision/recall report recorded (NOT done: needs a real run; template exists at docs/accuracy/phase1-accuracy-report-template.md)
- [ ] Decision record: docs/decisions/D-2026-26-appsec-and-infra-modules.md

Verified by running? No.

Known gaps: Semgrep syntax (taint mode, focus-metavariable, f-strings, JSX patterns, negative lookahead) and the `semgrep --test` CLI form were written from memory; `starter.yml` duplicates two new rules and must be trimmed after they pass; taint findings land on the sink line (accuracy harness needs a line tolerance); `rules/semgrep/tests/**` is now in the root eslint ignores and `.prettierignore` (added in the final review; no tsconfig must include the test files); the baseline report does not exist until a run.

## Sprint 9: Infrastructure (module 13)

Done when (docs/14): "Infra page live, or consciously cut (see section 6)."

- [ ] Trivy config mode (`scan.sh config`, `trivyConfigAdapter`, registry key `trivy-config`)
  Files: workers/scanners/trivy/scan.sh, trivy/src/config-adapter.ts and test, trivy/samples/raw-config-output.json, trivy/README.md, workers/scanners/src/index.ts
- [ ] Infra runner (module 13), file detection, optional `command` for the container runner, registered
  Files: workers/audit-worker/src/runners/infra.ts, infra/infra-files.ts, infra.test.ts, sandbox/container.ts, runners/index.ts
- [ ] `/v1/security/infrastructure` API and Infrastructure page
  Files: apps/api/src/security-modules/, apps/web/src/app/security/infrastructure/page.tsx, SecurityTabs.tsx
- [ ] Decision record: docs/decisions/D-2026-26-appsec-and-infra-modules.md (Trivy config, not Hadolint)

Verified by running? No.

Known gaps: the Trivy image must be rebuilt for config mode; the offline checks bundle and `--skip-check-update` are unverified (a missing bundle must show an error); Kubernetes grouping of generic YAML is a heuristic; module 13 has no ground truth or accuracy script yet (treated as not gated); Hadolint is not used pending counsel.

## Sprint 10: Remaining screens

Done when (docs/14): "All Phase 1 screens work on real data; axe checks pass."

- [ ] Audit compare API and compare page
  Files: packages/shared/src/compare-api.ts, apps/api/src/audit-compare/, apps/web/src/app/history/compare/page.tsx, apps/web/src/components/history/ (+ tests)
- [ ] History filter by project, project detail tabs, tech inventory page
  Files: apps/web/src/app/history/page.tsx, projects/[id]/page.tsx, projects/[id]/tech/page.tsx
- [ ] Navigation, hub links and an accessibility sweep by code reading
  Files: apps/web/src/components/Sidebar.tsx, ModuleTheme.ts, security/page.tsx, SecurityTabs.tsx (see INTEGRATION-LOG-web-nav.md)
- [ ] Axe checks pass (NOT done: no axe or browser accessibility test exists)

Verified by running? No.

Known gaps: no automated accessibility test, so "axe checks pass" cannot be ticked; the history page has no branch filter (ZIP uploads carry no branch); compare uses 500 items per list; empty and error states were reviewed by reading only.

## Sprint 11: Reports, audit log, retention

Done when (docs/14): "Report preview + reports list live."

- [ ] Report manifest, HTML/JSON/CSV renderers, required-sections invariant, manifest hash
  Files: packages/shared/src/reports.ts, settings-api.ts (+ tests)
- [ ] Migration 0012 (`reports`, `source_deletions`, retention columns, `object_deleted_at`)
  Files: apps/api/db/migrations/0012_reports_retention.sql
- [ ] Reports API with 5-minute signed links bound to the session
  Files: apps/api/src/reports/ (+ specs); env REPORT_URL_SECRET
- [ ] Settings API: policy, members, audit log (+ CSV), delete source with typed confirmation, deletion queue, retention sweeper (not scheduled), worker token scope `delete`
  Files: apps/api/src/org-settings/, apps/api/src/worker-auth/worker-token.ts and spec
- [ ] Reports list and preview pages; settings pages (policy, retention, members, audit log)
  Files: apps/web/src/app/reports/, apps/web/src/app/settings/, apps/web/src/components/reports/, components/settings/, lib/reports-api.ts, lib/settings-api.ts (+ tests)
- [ ] Tenant-isolation tests for `reports` and `source_deletions`
  Files: tests/tenant-isolation/reports-retention.test.ts
- [ ] Decision records: D-2026-23-reports-and-signed-links.md, D-2026-24-source-retention-deletion.md

Verified by running? No.

Known gaps: the deletion worker (`jobs/delete-source.ts`) exists and is registered but has never been run, so "deleted" is unproven; the retention sweeper is not scheduled and `source_retention_days = 0` is not implemented; expired report rows cannot be deleted by the app role; the input shape passed to `buildReportManifest` is cast and unverified; the inline SHA-256 needs a test-vector check; audit-log read is open to any member (owner decision); download relies on the session cookie being sent on a top-level navigation to the API origin.

## Sprint 12: Hardening, dogfooding, MFA, acceptance

Done when (docs/14): "Acceptance list (section 5) is all ticked."

- [ ] TOTP MFA (API, two-step login, recovery codes) and the web security page
  Files: apps/api/src/auth/mfa/, apps/api/db/migrations/0013_mfa.sql, packages/shared/src/mfa-api.ts, apps/web/src/app/settings/security/page.tsx, apps/web/src/components/auth/mfa/, LoginForm.tsx, lib/auth-api.ts
- [ ] 30-minute session idle timeout and Redis login throttle (fail-open)
  Files: apps/api/db/migrations/0014_session_idle.sql, apps/api/src/auth/ (login-throttle.ts, redis.provider.ts, auth.module.ts, auth.service.ts)
- [ ] Dogfood audit of this repo in CI (nightly and manual), not a required check
  Files: scripts/dogfood-audit.mjs, scripts/dogfood-audit.ps1, .github/workflows/dogfood.yml
- [ ] Review and acceptance documents
  Files: docs/security-review-phase1.md, docs/external-review-brief.md, docs/phase1-acceptance.md, docs/accuracy/phase1-accuracy-report-template.md
- [ ] CI covers migrations 0001-0014 in order, a second idempotent migrate run, and all isolation tests; `semgrep-rules` job added
  Files: .github/workflows/ci.yml
- [ ] Decision record: docs/decisions/D-2026-25-mfa-and-session-idle.md
- [ ] Acceptance list ticked (NOT done: needs real runs, the accuracy report, the internal review sign-off and the booked external review)

Verified by running? No.

Known gaps: login throttle fails OPEN if Redis is down; the MFA attempt limiter is in memory per process; `Buffer[]` into `bytea[]` through node-pg is unverified; no audit-log rows for MFA changes; no QR code; `apps/api/db/README.md` may still call `auth_get_session` read-only; the dogfood job assumes Docker-in-runner on GitHub-hosted runners and archives `git archive HEAD` only (uncommitted files are not audited, and `.git` is not in the archive); the acceptance document rows B2, B3, B12 and C must be checked against what exists.

## Suggested first-run order (when testing is allowed)

Run in order; stop at the first failure. This extends the order in docs/sprint-5-status.md.

1. `pnpm install` (commit the lockfile; the CI `--frozen-lockfile` steps need it).
2. `pnpm --filter @audit/shared --filter @audit/detector build`, then `pnpm -r build`. Fix type errors from parallel authoring first (shared exports, runner registry, finish-hook context, the `PlannedCheck` / `ModulePlannedCheck` rename, `reportSha256Hex`).
3. `pnpm -r typecheck` and `pnpm -r lint`.
4. `pnpm -r test` (unit tests: shared, api, web, audit-worker, scanners, accuracy-harness). Check the SHA-256 test vector in `packages/shared/src/reports.test.ts` first if hashing looks wrong.
5. Copy `.env.example` to `.env`; `docker compose -f infra/docker-compose.yml --env-file .env up -d` (or `scripts/dev-up`).
6. `pnpm --filter @audit/api migrate` twice: 0001 to 0014 must apply once, nothing on the second run.
7. Tenant isolation: `pnpm --dir tests/tenant-isolation install --ignore-workspace`, then `pnpm --dir tests/tenant-isolation test`. Check the assumptions listed at the end of docs/integration/a5, b5 and f7 first.
8. Build scanner images: `scripts/build-scanner-images.sh gitleaks trivy semgrep` (the Trivy image must be rebuilt for config mode). Confirm `trivy config --help` flags and the offline checks bundle.
9. Download databases: `scripts/trivy-update-db.sh` and `scripts/clamav-update-db.sh`.
10. Rule tests: `scripts/test-semgrep-rules.sh`. If the `semgrep --test` form is rejected, adjust the script header note and docs/rules-authoring.md. Then `semgrep --validate` on the rules if a rule fails to load.
11. Start the API, the ingest worker, the audit worker and the web app.
12. In the browser: sign up, create a project, upload a fixture ZIP, run an audit with all four implemented modules (01, 05, 06, 13). Check Findings, Overview, Coverage, Security (Secrets, Dependencies, AppSec, Infrastructure), History compare, Reports (create, preview, 5-minute link, download), Settings.
13. Negative tests: open a finding with a wrong transition; try to set "verified resolved" by hand (expect refusal); expired report link (410); Delete source with a wrong name (expect refusal); MFA enrol, login with code, recovery code once only; leave a session idle past 30 minutes (expect 401); stop Redis and try logins (expect fail-open warning).
14. Accuracy: `scripts/accuracy-secrets`, `scripts/accuracy-deps`, `scripts/accuracy-appsec`; record the baseline using docs/accuracy/phase1-accuracy-report-template.md.
15. Dogfood: `node scripts/dogfood-audit.mjs` locally, or run the Dogfood workflow by hand.
16. Push a branch and watch CI: check, validate-fixtures, no-mock-data, tenant-isolation, ingestion-corpus, semgrep-rules.

## Cross-wave open items

- Deletion worker: now exists (`workers/audit-worker/src/jobs/delete-source.ts`, registered in `main.ts`; API endpoints in `apps/api/src/org-settings/deletion-internal.*`). Never run; its contract with the API was matched by reading only.
- Retention sweeper not scheduled; `source_retention_days = 0` not implemented.
- `starter.yml` duplicates two new rules; remove them after the rules pass.
- `rules/semgrep/tests/**` is now ignored by root eslint and prettier; no tsconfig may include those files (check each tsconfig `include`).
- `apps/api/db/README.md` `auth_get_session` lines were corrected in the final review (migration 0014 makes it write `last_seen_at`).
- Scanner image digests and other `TODO(pin on first install/pull)` pins are still open.
- Decisions D-2026-05 to D-2026-26 wait for the owner.
