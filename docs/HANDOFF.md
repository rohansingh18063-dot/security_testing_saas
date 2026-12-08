# Handoff: where we stopped (2026-12-02, after the Phase 3-7 merge, Docker and e2e runs)

Read this first when starting a new session. Then read docs/test-run/PHASE37-SUMMARY.md and docs/phase37-acceptance.md (Phases 3-7), then docs/test-run/PHASE2-SUMMARY.md (Phase 2 results per area), docs/phase2-acceptance.md, docs/test-run/CONTRACT-CHANGES.md and, if it exists, docs/test-run/SUMMARY.md (Phase 1 results; it was not written when this was updated).

## What this project is
A security/quality audit SaaS (name not chosen yet). Specs are in `docs/` (00-14). The solo build plan is `docs/14-phase1-solo-build-plan.md`. The owner works alone with Claude; Claude builds with many parallel agents.

## Working rules the owner set (still in force)
- **The owner decides when to install, run, test or commit. Do not commit, push, reset or check out anything unless the owner asks.** The first install and test run (2026-12-01) and the Phase 2 merge and test were authorised explicitly; further runs need a new go-ahead.
- Never touch the owner's own Postgres (5432) or Redis (6379). Only containers, volumes and networks named `audit*` belong to this project.
- Explain in plain, short language. UI is light pastel (one colour per module), no dark fills.
- Do not lower `cleanupPeriodDays` (3650) in `C:\Users\amit3\.claude\settings.json`.
- Security invariants: no secret value stored, logged or shown (masking layers); all SQL uses bound parameters; tenant data only through `withTenant`; internal endpoints are token-authenticated; text-only rendering.

## Status of the first run (2026-12-01, Windows 11, Node 24, pnpm 9.0.0, Docker Desktop)
Sprints 0-12 and Phase 2 (merged into the live repo from `phase2/`) were installed, built, tested and, for the core flow, run end to end. Phase 2 was tested against a FAKE GitHub server, never a real GitHub App. Nothing is committed (git tree is all untracked). CI has never run on GitHub.

**Passed**
- `pnpm install` (10 workspace projects, no pin changes), build of shared, detector, api (nest) and web (`next build`, 40 routes); typecheck clean in every package.
- Unit tests: shared 633, detector 27, api 806 (71 jest suites), web 333, audit-worker 427 (+4 skipped, win32-only), scanners 133, accuracy-harness 51, ingest-worker 10, ingest-sandbox 154.
- Migrations 0001-0020 apply on Postgres 16 and re-apply as a no-op. Tenant isolation 955/955. Ingestion corpus 56/56.
- Docker: gitleaks, trivy, semgrep, ingest-sandbox and clamav images build. Trivy and ClamAV databases download. `semgrep --test` 21/21.
- End-to-end smoke: `node scripts/e2e-smoke.mjs` 85/85 (rerun after the fix); `node scripts/e2e-smoke-phase2.mjs` 201/201 (GitHub link, webhooks, clone-token, suppressions, baseline, standards, snapshot diff, SARIF, architecture, API inventory, DB schema, no secret leak). Signup to report download, hostile ZIP rejected, deletion worker ran, no fixture secret in any response.
- Accuracy: Secrets 9/9, Dependencies 9/9, no false positives.
- Phase 2 specifics: api-routes Semgrep rules 40/40 (all rules 61/61) and route discovery 0 missing, 0 extra on 6 fixtures; quality, gitleaks-git and github-clone images build and run hardened; history scan finds a deleted secret and no secret text reaches any output; migrations 0016-0020 apply twice.

**Failed or not good enough**
- AppSec (module 01) accuracy gate: FAIL on vuln-next-blog (precision 0.67). Overall 13 of 14 found, precision 0.81. Hard-coded secrets are reported twice (module 01 and 06) until the semgrep adapter routes CWE-798 to module 06.
- Module 13 (infra) has no accuracy baseline.

**Blocked or never run**
- MinIO images cannot be pulled; rustfs (`audit-s3-rustfs`, 59000/59001) is now defined in compose as `s3`/`s3-init` (D-2026-32, owner to confirm).
- Could not be tested: real GitHub App flow (install, revoke, real webhook payloads, rate limits), clone against github.com, a real egress policy (Docker Desktop cannot enforce github.com:443 only; the clone token shows in `docker inspect`), real browser (cookies across ports, CSP with Mermaid, SSE through a proxy), Linux, dogfood, axe, CI on GitHub.
- Not built or not wired: GitHub Action gate (CRA question), incremental scans (no `incremental-base` endpoint, no full-versus-targeted test), installation ownership proof, ProjectDto fields (commitSha, branch, autoSync).
- Privacy-critical open item: deleting the history bundle and manifest objects with source deletion and retention is not implemented.
- Full list: docs/known-unknowns.md (section "First-run status").

## How to start things (this project's ports are remapped)
Ports: Postgres 55432, Redis 56379, rustfs S3 API 59000 and console 59001 (all on 127.0.0.1), API 4000, web 3000. Compose project name is `audit`.
1. `.env` (gitignored) is created from `.env.example` by `scripts/dev-up.sh` or `.ps1`. Load it in Git Bash with `set -a; . ./.env; set +a`.
2. Services: `docker compose -p audit -f infra/docker-compose.yml --env-file .env up -d postgres redis s3 s3-init` (rustfs, container `audit-s3-rustfs`, buckets `uploads`, `workspaces`, `reports` created by `s3-init`).
3. Migrations: `pnpm --filter @audit/api migrate` (run twice; the second must say "database is up to date").
4. Build the packages that others import: `pnpm --filter @audit/shared --filter @audit/detector build`.
5. Commands that worked: `pnpm install --frozen-lockfile`; `pnpm -r typecheck`; `pnpm -r lint`; `pnpm -r test` (in apps/api use `npx jest --runInBand` if it is slow); `node scripts/check-no-inline-styles.mjs`; `node scripts/check-no-mock-data.mjs`; `node scripts/validate-fixtures.mjs`.
6. Tests outside the workspace: `pnpm install --dir tests/tenant-isolation --ignore-workspace` then `cd tests/tenant-isolation && npx vitest run` (needs `DATABASE_URL` and `DATABASE_MIGRATION_URL` from `.env`); same for `tests/ingestion-corpus` (`pnpm test`, about 90 s).
7. Images and databases: `scripts/build-scanner-images.ps1` (or `.sh`), `scripts/trivy-update-db.ps1`, `scripts/clamav-update-db.ps1`, `docker build -f workers/ingest-sandbox/Dockerfile -t audit-ingest-sandbox:local .`, `docker build -t audit-clamav:local workers/clamav`. Rule tests: `scripts/test-semgrep-rules.ps1`. Accuracy: `scripts/accuracy-secrets|deps|appsec.ps1`.
8. Full stack: API `node apps/api/dist/main.js` after `pnpm --filter @audit/api build`; web `next start -p 3000` after the web build; ingest-worker and audit-worker with `tsx src/main.ts`. **Start workers with ABSOLUTE paths** for INGEST_TMP_DIR, CLAMAV_DB_DIR, AUDIT_TMP_DIR, TRIVY_CACHE_DIR and RULES_DIR (they become docker bind-mount sources; relative values only work with cwd = repo root). Speedups applied 2026-12-01 (docs/test-run/apply-speedups.md): ingest AV via a long-running clamd (start `CLAMAV_DB_DIR=<absolute path> docker compose -p audit-clamd --env-file .env -f infra/docker-compose.clamd.yml up -d`; `CLAMD_SOCKET_VOLUME=audit-clamd-sock` in .env) takes about 2 s per upload instead of 20 to 80 s; Trivy now uses a /work scratch volume and optional `TRIVY_DB_VOLUME=audit-trivy-db` (run `scripts/trivy-db-to-volume.sh` after each trivy-update-db): module 05 about 8 to 11 s instead of about 47 s (one 62 s outlier seen). Without those env vars the old behaviour applies. On this host Windows Defender deletes EICAR in the ingest tree, so EICAR uploads end as `error` (fail closed), not `rejected`; use a custom ClamAV signature to test the infected path. Then `node scripts/e2e-smoke.mjs`. For Phase 2: delete `apps/api/tsconfig.tsbuildinfo` before `nest build` (a stale one leaves an empty dist); start `node scripts/fake-github.mjs` (port 4510) and a second API on 4001 with NODE_ENV=test, fake GITHUB_* values and GITHUB_API_BASE=http://localhost:4510, then `node scripts/e2e-smoke-phase2.mjs`. Without GITHUB_* the API answers 503 `github_not_configured` on the GitHub routes by design. Use `scripts/build-scanner-images.ps1` (the .sh breaks under Git Bash path conversion; or set MSYS_NO_PATHCONV=1).
9. Windows Defender deletes the EICAR test file on host paths; use a Docker volume for infected-file tests.

## Reset procedure (project `audit` only)
```
docker compose -p audit -f infra/docker-compose.yml --env-file .env rm -sf postgres
docker volume rm audit_postgres_data
docker compose -p audit -f infra/docker-compose.yml --env-file .env up -d postgres
# wait for pg_isready on 55432, then: pnpm --filter @audit/api migrate
```
The roles script `infra/postgres/init/00-roles.sql` only runs on an empty volume. Migration 0010 was edited in place after the first run, so only freshly created databases are safe. Redis can be flushed with `docker compose -p audit ... restart redis`. Never touch 5432 or 6379.

## Built so far
Sprint 0-12 table (all of it now installed and tested to the extent above):

| Sprint | What | Status file |
|---|---|---|
| 0 | Monorepo, local services, CI, shared contracts, scanner adapters, 6 sample apps, accuracy tool, API/web skeletons | docs/decisions/, docs/known-unknowns.md |
| 1 | Database + row-level security, tenant-isolation tests, login/sessions, orgs, web login + layout | docs/sprint-1-status.md |
| 2 | Projects + safe ZIP upload (validator sandbox, malware scan, worker, hostile-ZIP tests, web upload) | docs/sprint-2-status.md |
| 3 | Stack detector, audit state machine, plan engine, audit worker, live progress (SSE), 5-step wizard, history | docs/sprint-3-status.md |
| 4 | Gitleaks Secrets module, 4-layer secret masking, findings table + API, Security hub + Secrets page, accuracy scripts (finished 2026-12-01 after a resume) | docs/sprint-4-status.md |
| 5 | Trivy Dependencies + SBOM module (module 05): offline vuln DB, lockfile honesty, CycloneDX SBOM download, upgrade plan, licence summary, Dependencies page  | docs/sprint-5-status.md |
| 6 | Findings engine: fingerprint without line numbers, severity rubric, lifecycle with required justification, "verified resolved" only with evidence, Findings list + detail  | docs/sprints-6-12-status.md |
| 7 | Coverage model: planned checks, five outcomes, score formula 1.0.0, 80% display threshold, Overview, Coverage, Risk and trends pages  | docs/sprints-6-12-status.md |
| 8 | AppSec (module 01): 21 own Semgrep rules (JS/TS, Python), runner, AppSec page, rule tests and accuracy script (baseline now exists, see below) | docs/sprints-6-12-status.md |
| 9 | Infrastructure (module 13): Trivy config mode, runner, Infrastructure page  | docs/sprints-6-12-status.md |
| 10 | Audit compare, history by project, project detail and tech inventory, navigation and accessibility sweep by reading (no axe test) | docs/sprints-6-12-status.md |
| 11 | Reports (HTML/JSON/CSV, signed 5-minute links), audit log, retention, "Delete source now" (; the deletion worker `jobs/delete-source.ts` exists and is registered in the audit worker, never run) | docs/sprints-6-12-status.md |
| 12 | TOTP MFA, session idle timeout, Redis login throttle, dogfood workflow, review and acceptance documents  | docs/sprints-6-12-status.md |

**Phase 2 status: merged and tested locally, NOT accepted** (docs/phase2-acceptance.md: 2 of 5 conditions largely met, 2 partial, incremental scans No). The old "Phase 2 is staged" state is over: 221 staged files were copied byte-identical (`phase2/` can stay as a reference or be deleted by the owner), hub files wired, tsc and tests green. Phase 2 contents: A GitHub App integration (migrations 0016 and 0020, repo picker, commit pinning, webhooks, clone container, history bundle and secrets-history scan), B code quality and architecture (modules 09 and 10, Architecture Explorer), C API discovery and DB static analysis (modules 03 and 04), D suppressions, baselines, OWASP standards views, snapshot diff, SARIF export. Migrations are now 0001-0020. The GitHub Action gate is NOT built (needs the EU Cyber Resilience Act answer first, docs/phase2/github-action-gate.md). Not run against a real GitHub App. Incremental scans are not wired. Reports: docs/test-run/phase2-*.md and PHASE2-SUMMARY.md; plan and notes: `phase2/INTEGRATION-PLAN.md`, `docs/phase2/`.

Phase 1 acceptance documents: `docs/phase1-acceptance.md` (rows now carry the real "Verified by running?" results), `docs/security-review-phase1.md`, `docs/external-review-brief.md`, `docs/accuracy/phase1-accuracy-report-template.md`, `docs/accuracy/phase1-baseline-summary.md`.

## Next steps (the owner chooses the order)
1. Read docs/test-run/SUMMARY.md and answer the owner decisions listed at its end.
2. Implement deletion of the history bundle and manifest objects (privacy-critical) and the ProjectDto fields; wire incremental scans.
   (Phase 1 item) Fix the AppSec adapter (route CWE-798 to module 06, use `extra.metadata.severity`, strip the `rules.<folder>.` prefix) and re-run the accuracy scripts; add a module 13 baseline.
3. Build installation ownership proof for GitHub App links (blocker for real customers).
4. Real browser pass (login, cookies across ports, SSE, Mermaid CSP console), then an axe job.
5. Push to GitHub only when the owner asks, so CI runs for the first time; expect small fixes.
6. Real GitHub App test against a sandbox org (the fake server cannot prove real payload shapes, rate limits or revoke handling).
7. Legal review (Doc 13 section 1) and the external security review before real customers.

## Decisions waiting for the owner
- Decision records D-2026-05 to D-2026-31 are all "Proposed - owner to confirm".
- Confirm rustfs (D-2026-32) and pin its digest, base image digest pinning, Node 20 versus 22 or 24 for the target.
- Product name; MVP languages (recommended JS/TS then Python); alpha hosting; start the legal review before real customers.
- `/v1/internal/*` must be blocked at the network or proxy at deploy time (the ingest-result routes accept 15 MB before the token check).
- GitHub installation ownership proof: currently first link wins, with a global unique index (migration 0020); D-2026-27 open item 1, blocker for production.
- EU Cyber Resilience Act legal answer (docs/13 section 1 Q7) before any GitHub Action or CLI gate is built.
- Replace MinIO: rustfs stands in (D-2026-32), pin its digest.
- Decision records D-2026-27 to D-2026-31 (Phase 2) are Proposed.
- ZIP uploads exclude `.git`, so "secrets in git history" shows "Not assessed" for ZIPs; GitHub projects can assess it once a real clone runs.

## Workflow notes
Workflow scripts live in `C:\Users\amit3\.claude\projects\c--saas-TESTING\<session>\workflows\scripts\`; a cut-off workflow resumes with `Workflow({scriptPath, resumeFromRunId})` (finished agents come from cache). First-run workflow id `wf_2e6cd6ee-186`; Phase 2 merge and test script `merge2.js` in the session scratchpad.

## UI mockups
Private artifact: https://claude.ai/artifact/5F2cUJ6MyxwBdPTt2ob8jK (37 pages, 7 tabs). It is the UI source of truth for `apps/web`.

## PHASES 3-7: MERGED, TESTED END TO END WITH FAKES (2026-12-02), NOT ACCEPTED
Details: docs/test-run/PHASE37-SUMMARY.md, docs/phase37-acceptance.md, docs/test-run/phase37-*.md (docker-retry, escape-report-docker-desktop, e2e-retry, f1-verify), docs/test-run/semgrep-jwt-narrow.md; contract changes in docs/test-run/CONTRACT-CHANGES.md. The staging folder `phase37/` is now only a reference (the owner may delete it). Builder notes are in docs/phase37/notes/. Migrations are 0001-0034. Nothing is committed.

**Final status**
- Whole repo: `pnpm -r build`, `typecheck`, `lint` pass (0 errors, 16 warnings in apps/web). api jest 166 suites / 2422 tests, 0 failed; tenant-isolation 1050/1050 (19 files); shared 634; detector 27; web 623; audit-worker 878 (+4 skipped); scanners 133; accuracy-harness 51; ingest-worker 17; ingest-sandbox 154; live-runner 27; sandbox-runner 59; ai-metrics 9; ingestion-corpus 56.
- Docker: all five scanner images and the probe image built (sandbox, live-lighthouse, live-zap, live-axe, live-k6). Sandbox escape suite on Docker Desktop: 16/16 PASS, 0 ESCAPED. This is NOT the G4 test (WSL2 VM, runc, no gVisor, no AppArmor). Semgrep rule tests 175/175; fix-templates 29/29.
- E2E with fake LLM, fake OIDC and fake GitHub write API: Phase 3-7 stage off a 34/34 and c 20/20; stage on b d e f g 235/235; AI switched off again 9/9. Phase 1-2 regression on the final code: e2e-smoke 85/85, e2e-smoke-phase2 201/201.
- AppSec precision gate now passes on vuln-next-blog (1.00) after the JWT rule narrowing (docs/test-run/semgrep-jwt-narrow.md).
- Real product bugs found and fixed by these runs: LLM gateway had no real HTTP client; LoginGateModule not imported and `mfa_enrolment_required` missing from the shared schema; API crashed at boot from apps/api (fix-templates path); GitHub write routes answered internal_error or validated before the flag check; corrupt ZIP remediation bundle; duplicate `exports` broke `nest build`; migration 0024 grant, schema_migrations privilege and earlier items (see the summary).
- Gates: G3, G4, G5 and G6 are NOT MET. All risky features default OFF: FEATURE_AI_ENABLED, FEATURE_MODE_B_ENABLED, FEATURE_REMEDIATION_WRITE_ENABLED, FEATURE_LIVE_SCAN_ENABLED, FEATURE_BILLING_ENABLED. No code may enable them by default. Off answers 503, except billing (404 `feature_disabled`, by design).

**How to start the stack (Phase 3-7 e2e)**
1. Docker Desktop up (it also starts the owner's synora-* containers; never touch them, 5432 or 6379). `docker compose -p audit -f infra/docker-compose.yml --env-file .env up -d postgres redis s3 s3-init`; `set -a; . ./.env; set +a`; `pnpm --filter @audit/api migrate` (twice); `pnpm --filter @audit/shared --filter @audit/detector build`; `pnpm --filter @audit/api build` (delete `apps/api/tsconfig.tsbuildinfo` first if dist comes out empty); images with `scripts/build-scanner-images.ps1 <name>` (one name per call: sandbox, live-lighthouse, live-zap, live-axe, live-k6; probe image `docker build --target probe -t audit-sandbox-probe:local -f infra/sandbox/image/Dockerfile .`).
2. Phase 1-2 smokes: API on 4000 and a second API on 4001 with NODE_ENV=test and fake GITHUB_* values (GITHUB_API_BASE=http://localhost:4510), `node scripts/fake-github.mjs 4510 <app-public.pem>` (now has the write API), workers with absolute paths, then `node scripts/e2e-smoke.mjs` and `node scripts/e2e-smoke-phase2.mjs`.
3. Phase 3-7 e2e (`scripts/e2e-smoke-phase37.mjs`, header comment explains the stages; helpers `scripts/fake-llm.mjs` https :4520, `scripts/fake-oidc.mjs` :4530, `scripts/fake-github.mjs` :4510, `scripts/e2e-api-phase37.cjs` which boots the compiled AppModule with 4 network seams replaced, plus `scripts/e2e-phase37-on.mjs`, `e2e-phase37-on-d.mjs`, `e2e-phase37-on-fg.mjs`). `STAGE=off` (API with none of the new env; sections a, c), `STAGE=on` (all flags on in the test process only, fake LLM, workers with FEATURE_AI_ENABLED=true; sections b d e f g; set `NODE_EXTRA_CA_CERTS` to the fake LLM cert), `STAGE=off2` (AI off again; section b2). `SECTIONS=b,d` runs a subset. The local launcher scripts used for the recorded runs are in `.cache/p37/` (start-base.sh, start-on.sh, run-on-then-off2.sh; local, not part of the product).
4. Unit and integration commands: `cd apps/api && npx jest --runInBand`; `cd tests/tenant-isolation && npx vitest run`; `cd apps/web && pnpm typecheck && pnpm test && pnpm build`; per worker `pnpm exec tsc --noEmit && pnpm exec vitest run`; `MSYS_NO_PATHCONV=1 bash scripts/test-semgrep-rules.sh`; escape suite `cd workers/sandbox-runner; MSYS_NO_PATHCONV=1 SANDBOX_SECCOMP_PROFILE=<absolute path to infra/sandbox/seccomp-sandbox.json> npx tsx src/escape/cli.ts --runtime docker --report <file>` (the seccomp path must be absolute when run through pnpm).

**Known open items**
- Not as expected: billing off answers 404, not 503; network seams are replaced in the e2e API (webhook delivery-time DNS re-vetting is unit-tested only); Mode B "verified" positive path untested (e2e proves only that without Mode B nothing is "verified"); legacy routes without PermissionGuard (for example GET /v1/projects) serve un-enrolled member sessions until expiry (docs/sso.md); AI_POLICY_PORT unbound, so ai-triage is still enqueued for orgs with AI off (the gateway blocks it and meters one zero-token blocked_policy row).
- Tree-sitter not wired into the ai-triage job; module 01 runs all rule folders (results filtered); four global tables (compliance_*, status_*) writable by audit_app (USING true); web pages not built: T2 module pages, Mode B run page, SSO login, /login/mfa, /login/mfa-enrol, support access, /settings/compliance.
- Web app never exercised in a real browser; web vitest needed `pool: 'threads'` (default forks pool failed 3 SSR tests, root cause not isolated; possibly c:/C: path casing); jest "worker failed to exit gracefully" in apps/api (open handle); CI jobs unverified on GitHub; zap image base is a floating tag (digest pin TODO); Lighthouse quoted host-resolver-rules and the ZAP start.checkForUpdates flag need a run against an approved own target; safe-* fixtures have no ground truth for the new rule categories.

**Could not be tested** (needs real vendors or people): real LLM provider, real GitHub App (PR creation), Stripe, real IdP (Entra, Okta, Google), email delivery, real live scans (Lighthouse, ZAP, axe, k6), Mode B execution, independent sandbox pen-test (G4), legal blockers (DPA, k6/ZAP packaging, privacy wording, GitHub Action versus the EU Cyber Resilience Act), browser rendering, CI on GitHub.

**Remaining owner decisions**: D-2026-33 to D-2026-45 and docs/OWNER-DECISIONS.md Part 5 (all Proposed); allow re-scan-only verify without the Mode B gate; add an 'admin' role (live RoleSchema is owner|member); LLM vendor and DPA/ZDR terms; KMS vendor; email provider; Stripe test account; staff identity for compliance and status APIs; the global-table USING true policies; the EU CRA answer before any Action gate.

**Next steps**: 1) owner decisions above; 2) choose and contract real vendors (LLM with ZDR, KMS, email, Stripe, IdP) and re-run the fake-provider e2e against sandbox accounts; 3) commission the independent sandbox escape test (G4) and the external pen-test (docs/launch-prep/pentest/); 4) legal review (DPA, G3, G5, privacy wording; docs/launch-prep/); 5) real-browser pass and build the missing web pages; 6) close the open items above (AI_POLICY_PORT binding, PermissionGuard on legacy routes); 7) push to GitHub only when the owner asks, so CI runs for the first time. Launch-prep documents (security questionnaire pack, pen-test RFPs and other launch material) are in docs/launch-prep/; refresh any "pending" statements there before sending them to a partner.

## Memory-worthy status lines
- Phases 1-2 merged and green; Phases 3-7 merged 2026-12-02, unit-tested and run end to end with fakes (images built, escape suite 16/16 on Docker Desktop not G4, Semgrep 175/175, api jest 2422, e2e 54 + 235 + 9, smokes 85 and 201); nothing accepted; G3-G6 NOT MET.
- Migrations 0001-0034; ports Postgres 55432, Redis 56379, rustfs 59000; compose project `audit`; never touch 5432, 6379 or synora-*.
- Nothing committed; all FEATURE_* flags default false.

## UPDATE 2026-12-07: four code-side gaps closed and regression re-run (all green)
Done: AI_POLICY_PORT bound (AI-off orgs enqueue no ai-triage job), GitHub installation ownership proof via OAuth on install (migration 0035; needs GITHUB_CLIENT_ID/SECRET and the GitHub App option "Request user authorization (OAuth) during installation"), Delete source and retention now also delete history bundle + manifest objects and the retention sweeper is scheduled (migration 0036, docs/data-deletion.md), org-enforced MFA and RequirePermission apply to all SessionGuard routes. Counts: api jest 169 suites/2475, tenant-isolation 1067, e2e-smoke 85, phase2 e2e 215, phase37 e2e off 54 + on 241 + off2 9, web 623, next build ok. Reports: docs/test-run/fix-*.md and integrate-fixes-regression.md. Still open: 9 controllers still use @Roles('owner') (billing, crypto-keys, monitoring, notifications, residency, sandbox, live-results, ai-settings, support-access) and remediation/github-write lack @RequirePermission; has_history_bundle stays true after deletion (DB CHECK); manifest rows remain; no 'admin' role; everything in OWNER-DECISIONS.md; real vendors/pen-test/legal. Gates G3-G6 NOT met.

## UPDATE 2026-12-07: web pages added (integrated, all green)
New pages: /security/auth, /security/errors, /security/reliability, /security/ai-security, /security/tests (T2 modules 02, 11, 19, 20, 12); /sandbox and /sandbox/[runId] (Mode B runs, own sidebar module "sandbox"); /login/mfa, /login/mfa-enrol, /login/sso; /settings/support-access (extended) and /settings/support-access/log. Hub wiring: ModuleTheme, SecurityTabs (all 12 tabs now links), security hub cards, FINDING_MODULE_IDS (9 ids), settings hub card, remediation settings link. Web checks: tsc clean, lint 0 errors, vitest 688 tests / 48 files, no-inline-styles OK, next build OK. Still not built: /settings/compliance. API gaps per page are in docs/test-run/pages-*-note.md. Details: docs/test-run/pages-integrate.md.

Update 2026-12-07 (compliance page): /settings/compliance built as a text-only readiness page (all controls 'Not assessed', states NOT SOC 2 attested, no API calls because every compliance route is staff-token only). Web: tsc clean, vitest 699 passed / 49 files, no-inline-styles OK, lint 0 errors, next build OK. API gaps: docs/test-run/pages-compliance-note.md.

## UPDATE 2026-12-07: customer compliance endpoints (/v1/compliance) and live /settings/compliance
Routes (owner session + CSRF on POST; NOT x-staff-token; whole controller needs the NEW owner-only permission `compliance.manage`, so members and custom roles get 403): `GET /v1/compliance/controls` (catalogue + this org's readiness per control: met / not_met / not_assessed, basis customer_attested), `GET /v1/compliance/evidence[?controlId=]`, `POST /v1/compliance/evidence` (zod `CreateOrgEvidenceRequestSchema`: https link required, no credentials in the link, title 3-200, note up to 1000, strict, no client-supplied state), `GET /v1/compliance/summary` (counts + "NOT SOC 2 attested" statement), `GET /v1/compliance/report.csv` and `report.json` (text only, statement at the top). Code: apps/api/src/compliance/customer-compliance.{controller,service,report}.ts; shared: compliance.ts (NOT_ATTESTED_STATEMENT, ORG_EVIDENCE_LIMITS, schemas) and rbac.ts.
Rules: met only when a current evidence record exists (same pure rules as the staff gap assessment); stale = not_met; none = not_assessed; no endpoint sets a state. All customer evidence is labelled customer-attested. Staff evidence (global tables, 0034) is never read here: every query runs in withTenant. Cap 500 records per org; records are append-only (corrections use supersedesId).
MIGRATION 0037_org_compliance_evidence.sql (new, needed because 0034 evidence is global and staff-only): tenant table org_compliance_evidence, RLS ENABLE+FORCE, tenant_isolation USING+WITH CHECK on app.current_org_id, audit_app SELECT+INSERT only, append-only trigger. Applied to the local stack DB (55432); tenant-isolation suite 20 files / 1068 tests green with the table added to APPEND_ONLY in phase37-catalog.test.ts.
Web: apps/web/src/components/compliance/ComplianceLive.tsx + lib/compliance/api.ts; the static catalogue is a labelled fallback only (loading, API error, 403). Run log: docs/test-run/api-compliance-customer.md. The gaps listed in docs/test-run/pages-compliance-note.md are closed except: the staff assessment is still operator-wide (by design), and evidence cannot be uploaded (links only).

Update 2026-12-07 (Copy fix prompt): lib/findings/fix-prompt.ts (pure, browser-only, redacts secrets, caps snippet and bulk at 10) and components/findings/FixPromptButton.tsx (clipboard + textarea fallback, Show prompt disclosure); on /findings/[id] and as 'Copy all shown (max 10)' on /findings (/fixes redirects to /remediation, which has no finding data). Web: tsc clean, vitest 720 passed / 51 files, no-inline-styles OK, lint 0 errors. Log: docs/test-run/fix-prompt-button.md.

## Push protection (secrets-lookalikes)
Fixture/test tokens were reshaped so GitHub partner patterns do not match (Stripe sk_live_ and Slack xoxb- removed from fixtures; built at runtime in scripts). See docs/test-run/fix-push-secrets.md. Vuln fixtures still flagged by our gitleaks.toml generic rule at the same lines.

Update 2026-12-07 (web gaps): features that are off no longer spam the console or retry (lib/feature-off.ts, lib/ai/gate.ts uses the existing /remediation/status before AI routes; GitHub off shows "not set up"), any 403 mfa_enrolment_required sends the user to /login/mfa-enrol (api-client.ts), unused login() removed from lib/auth-api.ts. Web: tsc clean, vitest 737 passed / 55 files, no-inline-styles OK, lint 0 errors. Log: docs/test-run/fix-web-gaps.md.

Update 2026-12-08 (Phase B7, accuracy gate and storage): MIGRATION 0038_accuracy_runs.sql (global table, audit_app SELECT only, append-only, written only by SECURITY DEFINER accuracy_record_run; applied to local DB 55432, 19 rows from accuracy-all.json loaded). API GET /v1/accuracy/summary (any signed-in user) and POST /v1/staff/accuracy/runs (staff token, role 'status'); loader scripts/load-accuracy-results.mjs; page /accuracy under Security Center; CI .github/workflows/accuracy.yml (never run on a runner, actions pinned by tag only). Tenant-isolation 1075, api jest 2611, shared 640, web vitest 744. Log: docs/test-run/phaseB-B7.md.
