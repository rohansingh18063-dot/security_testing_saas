# Evidence index

Date written: 2026-12-02. Maps each evidence ID used in the questionnaire pack to repository files. All paths are relative to c:\saas_TESTING. Read-only compilation: the files were read, no service was started, and no test was re-run for this index. Test counts are copied from the cited reports, not re-measured.

How to read "Kind":
- Design = specification or decision record, proves intent only.
- Test report = written record of a run on the developer machine (Windows 11, Node 24, Docker Desktop, Postgres 16, 2026-12-01). Not independent.
- Code = source file; existence is not proof of behaviour.
- Checklist = review document with empty result columns.

Nothing below is an independent audit, a certification or a penetration test report. None exists.

## Evidence IDs

| ID | Supports | Files | Kind | What it shows, and its limit |
|---|---|---|---|---|
| E-01 | Architecture, zones, storage, threat model | docs/04-system-architecture-and-infrastructure.md; docs/05-security-architecture-and-threat-model.md; docs/11-deployment-and-devops-plan.md | Design | Intended architecture, 20 threats, deployment plan. Draft dated 2026-11-30, not independently reviewed. Cloud vendor not chosen |
| E-02 | Maturity of phases 1 and 2 | docs/phase1-acceptance.md; docs/phase2-acceptance.md | Test report summary | Per-requirement "verified by running" columns. Phase 1 has partials (no axe, no external review; the AppSec gate now passes after the JWT rule narrowing, docs/test-run/semgrep-jwt-narrow.md); Phase 2 not accepted |
| E-03 | Current state, open items, working rules | docs/HANDOFF.md; docs/known-unknowns.md; docs/OWNER-DECISIONS.md | Status | States nothing is committed, CI never ran, privacy-critical deletion gap, installation ownership proof missing, internal endpoints need edge blocking. Decision records are "Proposed" |
| E-04 | Docker and scanner hardening, local-only limits | docs/test-run/PHASE2-SUMMARY.md; docs/test-run/phase2-docker-scanners.md; docs/test-run/d2-images-scanners.md; docs/test-run/docker-ingest.md | Test report | Hardened container runs; images build; limits: egress allow-list unenforceable on Docker Desktop, clone token visible in `docker inspect`, no digest pinning, Linux untested |
| E-05 | ZIP and sandbox safety | tests/ingestion-corpus/ (corpus.test.ts, coverage.test.ts, README.md); workers/ingest-sandbox/src/checks.ts; workers/ingest-sandbox/Dockerfile; docs/test-run/ingest.md; docs/test-run/docker-ingest.md; docs/decisions/D-2026-09-ingest-limits.md | Test report, code | Corpus 56/56; ingest-sandbox 154 unit tests; hand probes of no network, read-only root, uid 65532. Egress and timeout kill not automated; Linux untested |
| E-06 | Tenant isolation | tests/tenant-isolation/ (matrix.test.ts, catalog.test.ts, findings-catalog.test.ts, coverage-scores.test.ts, reports-retention.test.ts and others); apps/api/db/migrations/0001-0020 (and 0021-0034); docs/test-run/p10-db-isolation.md; docs/test-run/phase2-db.md; docs/decisions/D-2026-05-db-access-rls.md | Test report, code | 955/955 on migrations 0001-0020. Phase 3-7 run (docs/test-run/PHASE37-SUMMARY.md, phase37-f1-verify.md): 1050/1050 in 19 files including migrations 0021-0034; catalog level only for the new tables (no per-table cross-tenant write tests for live, sandbox, llm, sso, billing, keys); 4 global tables USING true for audit_app |
| E-07 | Authentication, tokens, MFA, CSRF | apps/api/src/auth/; apps/api/src/auth/mfa/; apps/api/src/worker-auth/worker-token.ts and worker-token.spec.ts; apps/api/src/ingest/job-token.ts; apps/api/src/auth/login-throttle.ts; apps/api/db/migrations/0004, 0013, 0014; docs/test-run/p2-api-core.md; docs/decisions/D-2026-06-auth-sessions.md; D-2026-25-mfa-and-session-idle.md | Test report, code | API 806 tests across 71 suites pass (includes these specs). RFC 6238 vectors pass. No real browser, no real-Redis brute-force test |
| E-08 | End-to-end behaviour | docs/test-run/r2-e2e.md; docs/test-run/phase2-e2e.md; scripts/e2e-smoke.mjs; scripts/e2e-smoke-phase2.mjs | Test report | 85/85 and 201/201 checks: signup to report download, hostile ZIP rejected, foreign-org 404, internal endpoints 401 without token, no fixture secret in any response, deletion worker ran. Fake GitHub only. Phase 3-7 (docs/test-run/phase37-e2e-retry.md): off a 34/34, c 20/20, on b d e f g 235/235, AI off again 9/9, against fake LLM, OIDC and GitHub write API; smokes re-run on the final code (85/85, 201/201) |
| E-09 | GitHub integration | docs/test-run/phase2-api-github.md; docs/decisions/D-2026-27-github-app-integration.md; scripts/fake-github.mjs; apps/api/src/github/ | Test report, code | Works against a fake server. Not tested with a real GitHub App |
| E-10 | Internal security review checklist | docs/security-review-phase1.md | Checklist | 94 items with file pointers and pass criteria. All Result cells empty: not signed off |
| E-11 | External review | docs/external-review-brief.md; docs/launch-prep/pentest/ingestion-and-isolation-review-rfp.md; docs/launch-prep/pentest/g4-sandbox-escape-pentest-rfp.md | Draft | Requests for review written. Nothing booked, no report |
| E-12 | Operational readiness (docs/11 section 11) | docs/operational-readiness-checklist.md | Checklist | Nine items, none Done. Restore test, runbooks, tabletop, legal, kill-switch exercises, sandbox attack are Not done or Partly |
| E-13 | Feature flags, gates, AI and write safety | docs/llm-gateway.md; docs/decisions/D-2026-33-ai-gateway-and-policy-tiers.md; docs/sandbox-gate-G4.md; docs/live-gate-G5.md; docs/github-write-scope.md; apps/api/src/llm/; apps/api/src/sandbox/; apps/api/src/live-targets/; apps/api/src/github-write/ | Design, code | Built and wired, flags default false, gates G3-G6 NOT MET. Run end to end against fake providers only (docs/test-run/phase37-e2e-retry.md); escape suite 16/16 PASS on Docker Desktop is not the G4 test (docs/test-run/phase37-escape-report-docker-desktop.md). Never run against a real vendor |
| E-14 | Support access and staff tooling | docs/decisions/D-2026-45-compliance-public-and-support-access.md; apps/api/src/support-access/ | Design, code | Customer-granted, time-limited, logged. Staff identity is a token without MFA. Open decisions listed |
| E-15 | Retention and deletion | docs/decisions/D-2026-24-source-retention-deletion.md; apps/api/db/migrations/0012_reports_retention.sql; apps/api/src/org-settings/source-deletion.service.ts; workers/audit-worker/src/jobs/delete-source.ts | Design, code, partial run | Deletion queued and worker ran; sweeper not scheduled; history bundle and manifest deletion not implemented; object removal not independently confirmed (docs/phase1-acceptance.md row B18) |
| E-16 | CI, dependency updates | .github/workflows/ci.yml; .github/workflows/dogfood.yml; .github/dependabot.yml; .github/pull_request_template.md | Code | Workflows parsed only; never executed on GitHub. Actions use major version tags |
| E-17 | Quotas, abuse limits | docs/decisions/D-2026-09-ingest-limits.md; docs/decisions/D-2026-13-sse-progress.md; apps/api/src/billing/ | Design, code | Ingest and SSE caps exist; plan quotas and per-tenant concurrency UNVERIFIED; no load test |
| E-18 | Compliance posture | docs/soc2-readiness.md; apps/api/src/compliance/; packages/shared/src/compliance.ts | Design, code | Readiness tooling only. The document states the product is not SOC 2 compliant, certified or attested |
| E-19 | SSO, enforced MFA, custom roles | docs/sso.md; docs/decisions/D-2026-42-sso-and-rbac.md; apps/api/src/sso/; apps/api/src/rbac/; apps/api/db/migrations/0031_sso_mfa_rbac.sql | Design, code | Exercised against a fake OIDC server in the Phase 3-7 e2e (docs/test-run/phase37-e2e-retry.md); never tested against a real identity provider; legacy routes without PermissionGuard still serve un-enrolled member sessions until expiry (docs/sso.md) |
| E-20 | Keys, BYOK, residency | docs/key-management.md; docs/decisions/D-2026-43-keys-byok-and-residency.md; apps/api/src/crypto-keys/; apps/api/src/residency/; apps/api/db/migrations/0032_tenant_keys_residency_byok.sql | Design, code | Key rotation covered by unit tests and the Phase 3-7 e2e (local key store); local-dev key provider refused in production; not for bulk data |
| E-21 | Automated test volume | docs/test-run/PHASE2-SUMMARY.md; docs/test-run/phase2-base.md; phase2-api-core.md; phase2-web.md; phase2-worker-scanners.md | Test report | shared 633, detector 27, api 806, web 333, audit-worker 427 (+4 skipped), scanners 133, harness 51, isolation 955, ingest sandbox 154 |
| E-22 | Scanner accuracy | docs/accuracy/phase1-baseline-summary.md; docs/accuracy/secrets-baseline.md; dependencies-baseline.md; appsec-baseline.md; fixtures/ | Test report | Secrets 9/9, Dependencies 9/9; AppSec gate now PASS (vuln-next-blog 1.00 after JWT rule narrowing, docs/test-run/semgrep-jwt-narrow.md; docs/accuracy/phase1-baseline-summary.md still shows the older 0.67 and 0.81 figures); module 13 no baseline; small own fixtures |

## Claim to evidence map

| Claim in the pack | Where claimed | Evidence |
|---|---|---|
| Row-level security on all tenant tables, tested | architecture 4, threat T06, questionnaire 3.1-3.2 | E-06 |
| 955 isolation tests pass (migrations 0001-0020) | threat T06, questionnaire 3.2 | E-06 |
| Phase 3-7 isolation tested at catalog level, not independently verified | questionnaire 3.3, architecture 9 | E-06, docs/test-run/PHASE37-SUMMARY.md |
| Hostile ZIP corpus 56/56 | threat T01-T03 | E-05 |
| Scanner containers: no network, read-only, non-root | architecture 4, threat T04 | E-04, E-05, workers/audit-worker/src/sandbox/container.ts and container.test.ts |
| Four-layer secret masking | architecture 4, threat T14, questionnaire 4.6 | E-10 section 3; packages/shared/src/mask.ts; apps/api/db/migrations/0008_audit_findings.sql; tests/tenant-isolation/audit-findings-mask.test.ts; E-08 |
| Argon2id, MFA, CSRF, throttle | questionnaire 2.1-2.6 | E-07, E-08 |
| Signed 5-minute report links | questionnaire 4.7 | apps/api/src/reports/report-link.service.ts and spec; E-08 |
| Workers hold no DB credentials; job tokens | architecture 3, questionnaire 2.7 | E-07, E-10 section 4; workers/audit-worker/src/config.ts |
| AI is off by default and gated | architecture 7, 8; questionnaire 11 | E-13 |
| No vendor ZDR agreement on file | architecture 7, questionnaire 10, 11 | UNVERIFIED: absence of evidence; E-03 and docs/OWNER-DECISIONS.md name it an open owner and counsel item |
| Mode B, live scan, write flags off, gates unmet | architecture 8, questionnaire 12 | E-13 |
| Deletion: owner-only, typed name, worker | questionnaire 9.3 | E-15, E-08 |
| History bundle deletion not built | questionnaire 9.4 | E-03 |
| Retention sweeper not scheduled | architecture 6, questionnaire 9.2 | E-15 |
| No backups or restore test | architecture 6, questionnaire 6.5 | E-12 |
| No certification held | questionnaire 1.1 | E-18 |
| No external pen test, no independent review | all documents | E-11 (drafts only), E-10 (unsigned) |
| CI never ran on GitHub | questionnaire 3.4, 8.3 | E-02, E-03, E-16 |
| Installation ownership proof missing | architecture 5, threat residual 5 | E-03, E-09 |
| Accuracy numbers | threat residual 2, questionnaire 8.9 | E-22 |

## Gaps in evidence (do not paper over)

1. No document records who reviewed what and when. The sign-off block in docs/security-review-phase1.md is empty.
2. No commit hash exists for any test run (nothing committed), so a reviewer cannot reproduce a run against a fixed revision. Evidence reports carry dates only.
3. Phase 3-7 test results now exist (docs/test-run/PHASE37-SUMMARY.md, docs/phase37-acceptance.md) and were folded into this pack on 2026-12-02. Phase 3-7 is not accepted and gates G3-G6 are NOT MET. Re-check those files for anything newer before sending the pack to a partner.
4. The claim "no vendor ZDR agreement" is an absence claim from reading the repository. Owner to confirm.
5. Insurance, staff policies, background checks and similar corporate controls have no files at all.
6. Hosting, region, encryption at rest, TLS, backups and monitoring have no evidence because production does not exist.

## Maintenance rule

When a status changes, change it in standard-questionnaire-answers.md with a date and add the evidence file here first. Never raise a status without a new file in this index.
