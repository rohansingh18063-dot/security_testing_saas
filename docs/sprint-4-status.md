# Sprint 4 status

Date: 2026-11-30. Scope: docs/14-phase1-solo-build-plan.md, Sprint 4 (scanner framework and the Secrets module).

**Honest summary: Sprint 4 code, SQL and tests are written. Nothing has been run.** No install, no build, no typecheck, no migration, no test, no container. Every "built" below means "files exist", not "works". The owner asked for build only. Parts were written in parallel by different agents against shared contracts, so expect interface mismatches on the first run.

Done when (docs/14): "Secrets found on fixtures; no secret value ever stored or shown unmasked; Security -> Secrets page live."

Honesty rules for this sprint: (1) no secret value is stored, logged, transmitted or shown (D-2026-14); (2) ZIP uploads exclude .git/, so "Secrets in git history" is always 'not_assessed / no_git_history_in_upload', never passed (D-2026-15); (3) scanner containers have no network, a read-only workspace and never run scanned code (D-2026-16). "No issues found" means "in assessed scope".

All files named here exist as of the Sprint 4 reconciliation (read, not executed). Nothing has been built, run or tested.

## Done-when item A: secrets are found on the fixtures

| # | Check | Built (files) | Verified by running? |
|---|---|---|---|
| A1 | Generic container runner: network none, read-only root, cap-drop ALL, workspace :ro at /scan, out dir at /out, timeout and abort | workers/audit-worker/src/sandbox/container.ts | No |
| A2 | Secrets runner (module '06') registered in the runners registry; image from SCANNER_IMAGE_GITLEAKS; version from label org.audit.scanner.version | workers/audit-worker/src/runners/secrets.ts, runners/index.ts | No |
| A3 | Error mapping: image missing -> tool, daemon unreachable -> infra, timeout -> timeout, other non-zero exit -> tool | workers/audit-worker/src/runners/secrets.ts | No |
| A4 | gitleaks image (v8.21.2 upstream tag, distroless nonroot, `gitleaks dir /scan --redact=100`, exit code 0) | workers/scanners/gitleaks/Dockerfile | No |
| A5 | gitleaks adapter parses /out/gitleaks.json into normalized findings | workers/scanners/src | No |
| A6 | Worker posts findings to the API with retry on network/5xx only | workers/audit-worker/src api-client postFindings | No |
| A7 | Internal ingest endpoint: token audit id must match, module must be running, 5 MB limit, one transaction, ON CONFLICT DO NOTHING | apps/api/src/audits/internal | No |
| A8 | audit_findings table: RLS enabled and forced, append-only grants, parent-check trigger, unique key for idempotent inserts | apps/api/db/migrations/0008_audit_findings.sql, apps/api/db/README.md | No |
| A9 | IMPLEMENTED_MODULES contains '06', so the plan marks Secrets "will run" and other modules stay 'module_not_implemented'. (Update, Sprint 5: IMPLEMENTED_MODULES is now ['06','05'].) | packages/shared/src/modules.ts, plan.test.ts | No |
| A10 | Fixtures contain fake secrets and ground-truth entries; accuracy script compares found rule/file/line to ground truth | fixtures/*/ground-truth.json; scripts/accuracy-secrets | No |

## Done-when item B: no secret value is ever stored or shown unmasked

| # | Check | Built (files) | Verified by running? |
|---|---|---|---|
| B1 | Layer a: scanner redaction (--redact) and the adapter dropping Secret, Match, Line and raw | workers/scanners/gitleaks/Dockerfile; workers/scanners/src | No |
| B2 | Layer b: shared mask helpers (MASK_FIXED, SECRET_RULE_PREFIXES, buildMaskedSnippet, isMaskedSnippet, containsLikelySecret, scrubText) and FindingsIngestRequestSchema | packages/shared/src/mask.ts, findings-api.ts | No |
| B3 | Layer c: CHECK audit_findings_secret_masked on module '06' | apps/api/db/migrations/0008_audit_findings.sql | No |
| B4 | Layer d: API mapper re-checks every evidence_masked; web renders only values passing isMaskedSnippet | apps/api/src/security, apps/web/src/components/security | No |
| B5 | Validation errors never echo the offending value; code 'unmasked_evidence' | apps/api internal findings endpoint | No |
| B6 | Runner and endpoint log counts and ids only | audit-worker runner, API service | No |
| B7 | Test that greps the worker report, the DB and the API/HTML output for the fixtures' fake secret strings | tests (tests/tenant-isolation/audit-findings-mask.test.ts and the unit tests; not yet run) | No |
| B8 | Decision record | docs/decisions/D-2026-14-secret-masking.md | Not applicable (document); not reviewed by the owner |

## Done-when item C: Security -> Secrets page live

| # | Check | Built (files) | Verified by running? |
|---|---|---|---|
| C1 | GET /v1/security/secrets (optional projectId) returns per-project checks and findings from the latest terminal audit that has a module 06 row | apps/api/src/security/security.module.ts and controller/service | No |
| C2 | GET /v1/audits/:id/findings?moduleId= (404 if the audit is not visible) | apps/api/src/security | No |
| C3 | Check 'secrets_in_files' derived from module status (completed with zero findings = passed, else failed; other states map to same-named outcome; no audit = not_assessed 'no_audit_yet') | apps/api/src/security | No |
| C4 | Check 'secrets_in_git_history' always not_assessed 'no_git_history_in_upload' with the exact text in D-2026-15 | packages/shared/src/outcome.ts (new reason code); apps/api/src/security; web copy | No |
| C5 | /security hub (replaces the Sprint 1 stub) and /security/secrets with real data, rose theme, no mock data | apps/web/src/app/security, apps/web/src/lib/security-api.ts, apps/web/src/components/security | No |
| C6 | Tenant isolation for audit_findings and the new endpoints | tests/tenant-isolation (confirm updated) | No |
| C7 | Decision records for history and containers | docs/decisions/D-2026-15-git-history-for-zip.md, D-2026-16-scanner-container-framework.md | Not applicable (documents); not reviewed by the owner |

## Suggested first-run order (when testing is allowed)

Run in order; stop at the first failure.

1. `pnpm install` (new packages and a new lockfile; commit it).
2. `pnpm -r build`. Fix type errors from parallel authoring first (shared exports, runner registry, adapter imports).
3. Build scanner images with scripts/build-scanner-images (.sh or .ps1; builds `audit-scanner-gitleaks:local` with workers/scanners/gitleaks as the build context). On first build confirm `gitleaks dir --help` accepts the flags in the Dockerfile and that the label org.audit.scanner.version is set.
4. Set environment (SCANNER_IMAGE_GITLEAKS if not default, WORKER_TOKEN_SECRET and the rest from sprint-3-status.md). Neither the API nor the worker loads .env itself.
5. `docker compose -f infra/docker-compose.yml --env-file .env up -d`, then `pnpm --filter @audit/api migrate` twice (0008 must apply once and nothing on the second run).
6. `pnpm typecheck` and `pnpm test`, including the tenant-isolation tests and the mask tests.
7. Start the API, the ingest worker, the audit worker and the web app (as in sprint-3-status.md).
8. In the browser: sign up, create a project, upload the vuln-express-shop ZIP from fixtures/ (check the exact file name there).
9. Run a new audit with Secrets selected. Expect module.completed for 06 and a final status of completed_partial (other modules are still not built).
10. Open Security -> Secrets: expect findings shown as a rule prefix plus 12 asterisks only, and 'Secrets in git history' shown as "Not assessed" with the ZIP text.
11. Grep the gitleaks report in the job directory, the audit_findings table and the API responses for the fixtures' fake secret strings. Expect no hits.
12. Run scripts/accuracy-secrets.sh or .ps1 (work files in .accuracy-out/, git-ignored) and compare with fixtures/*/ground-truth.json.
13. Negative tests: post an unmasked snippet to the internal endpoint (expect 400 'unmasked_evidence'); try to INSERT an unmasked row as audit_app (expect CHECK violation); stop Docker (expect an infra error and retries); remove the image (expect "Scanner image not built").

## Known gaps and risks

- No test run yet. Expect typos, wrong imports and SQL errors on first run.
- No history scan for ZIP uploads (D-2026-15); needs a GitHub source in Phase 2.
- gitleaks rules need calibration on the first run (lookalike values, an allowlist for test and example files).
- Severity and confidence are provisional until the Sprint 6 severity engine.
- No suppression or acknowledge workflow until Sprint 6; a false positive stays listed.
- Findings are not deduplicated across audits; each audit stores its own rows.
- Scanner image digests are unpinned (tags only); see D-2026-16.
- The generic JWT-secret fixture may need a custom gitleaks rule; the default rules may miss it.
- The mask hides the value for good; users cannot reveal it and must open the file and line.
- Free-text fields are guarded by a heuristic, not an exact pattern (D-2026-14); titles are built from rule names, not file content.
- The audit worker needs the Docker socket, which is root-equivalent on the host (D-2026-16).
- The all-zero system user id used for worker writes still needs owner confirmation (from Sprint 3).
- Carried from Sprint 3: /v1/internal/* needs a network rule at deploy time; SSE caps are per process; the reconciler is not leader-elected.
- Decisions D-2026-14, 15 and 16 are proposals; the owner has not confirmed them.
