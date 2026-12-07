# Phase 3-7 merge and test: summary (2026-12-02)

Source reports: docs/test-run/phase37-*.md (16 files), contract changes: docs/test-run/CONTRACT-CHANGES.md. Later runs: phase37-docker-retry.md, phase37-escape-report-docker-desktop.md, phase37-e2e-retry.md, phase37-f1-verify.md, semgrep-jwt-narrow.md. Every count below is copied from those reports; the documentation step re-ran nothing. Nothing is committed. No real LLM, GitHub, Stripe, IdP, email or live target was contacted.

## Overall verdict
- Merge: DONE (757 files copied byte-identical, hub files wired, migrations 0021-0034 added).
- Static checks and unit tests: GREEN. Whole-repo `pnpm -r build`, `typecheck` and `lint` (0 errors, 16 warnings in apps/web) pass (phase37-f1-verify.md).
- Docker part: DONE. All five scanner images plus the probe image built. Sandbox escape suite on Docker Desktop: Overall PASS, 16/16 probes, 0 ESCAPED, 0 INCONCLUSIVE. This is necessary, not sufficient, and NOT a replacement for the independent G4 pen-test (WSL2 VM, runc, no gVisor, no AppArmor profile). Semgrep rule tests: 175/175; fix-templates 29/29.
- Real stack end to end: DONE with fakes (fake LLM, fake OIDC, fake GitHub write API). api jest 166 suites / 2422 tests, 0 failed; tenant-isolation 1050/1050; e2e-smoke 85/85; e2e-smoke-phase2 201/201 (no regression against the Phase 1-2 baselines of 85 and 201); Phase 3-7 e2e: stage off a 34/34 and c 20/20 (54 checks), stage on b d e f g 235/235, AI switched off again 9/9.
- AppSec precision gate: now PASS on vuln-next-blog (precision 1.00, recall 0.80, FP 0) after the JWT rule narrowing (docs/test-run/semgrep-jwt-narrow.md).
- Still not done: no phase is accepted and no gate is met (G3, G4, G5, G6 NOT MET). No real LLM, GitHub App, Stripe, IdP, email, live scan, Mode B execution, browser pass, or CI on GitHub.

## Results per area
| Area | Commands | Result | Remaining issues |
|---|---|---|---|
| Copy (m1) | cmp of every file | 757 copied, 0 mismatches; 2 collisions (settings/security page overwritten as planned; performance page resolved later by wire-web-hub) | `phase37/` and the `.bak` file kept as reference |
| Install and build | `pnpm install`, shared and detector build, tsc | 13 workspace projects, no pin change; shared 634 tests (baseline 633); detector 27 | none |
| Wiring (6 integrators) | read-only checks | shared barrel (21 files), checks and modules, api-core env and worker scopes, api module wiring, web hub (62 pages, 0 dead links), workers, CI | see "Open wiring items" |
| Database 0021-0034 | `pnpm run migrate` twice, from an empty volume; `npx vitest run` in tests/tenant-isolation | 34 migrations apply, re-apply is a no-op; tenant-isolation 1050/1050 in 19 files (baseline 955 in 17; +30 remediation-db, +65 phase37-catalog) | no per-table cross-tenant write tests for live, sandbox, llm, sso, billing, keys (catalog level only); 4 global tables have USING true for audit_app |
| API: llm, ai, t2 | tsc, jest src/llm src/ai src/t2, eslint, SQL PREPARE as audit_app | 18 suites, 358 tests pass; 35/35 SQL prepared; 0 lint issues; injection corpus 102 tests | t2 controller and scope service untested; no live DB use beyond PREPARE |
| API: remediation, sandbox, github-write, live-targets, live-results | tsc, jest | 26 suites, 412 tests pass; 108/110 SQL prepared (2 fragments skipped) | Mode B and live scans never executed |
| API: advisory, readiness, reports-pdf, sso, rbac, crypto-keys, residency, billing, notifications, monitoring, compliance, support-access | tsc, jest, SQL prepare, catalog | 50 suites, 809 tests pass; 181/181 SQL OK; readiness property tests 3000 seeded runs each | row-level CHECK violation tests absent; one rbac conditional FOR UPDATE statement not auto-checked |
| Web | typecheck, lint, vitest, check-no-inline-styles, next build, next start smoke | typecheck clean; lint 0 errors, 16 warnings; vitest 43 files / 623 tests (baseline 333); build OK; /methodology and /status 200, protected pages 307 to login | no authenticated render against the API, no real browser |
| Workers | tsc and vitest per package | audit-worker 878 (+4 skipped; baseline 430); sandbox-runner 59; live-runner 27; scanners 133; accuracy-harness 51; ai-metrics 9; ingest-worker 17 (baseline 10); ingest-sandbox 154; injection corpus through the context builder 174; real tree-sitter wasm 3 tests | one flaky 5 s timeout seen once (runners/db/collect.test.ts); tree-sitter not wired into the ai-triage job |
| Docker | build-scanner-images (5 images + probe), escape harness, test-semgrep-rules, fix-templates jest | Images built (sandbox 451 MB, live-lighthouse 1.4 GB, live-zap 3.49 GB, live-axe 3.35 GB, live-k6 108 MB); escape suite 16/16 PASS on Docker Desktop (not G4); Semgrep 175/175 (all rules 61, api-routes 40, auth 15, errors 9, reliability 10, ai-security 14, test-audit 9, java 10, go 7); fix-templates 29/29; sandbox-runner 59/59, live-runner 27/27 | Live runners never run against a target; Lighthouse quoted host-resolver-rules and ZAP start.checkForUpdates flag untested; zap base is a floating tag (digest pin TODO); safe-* fixtures have no ground truth for the new rule categories |
| E2E (fake providers) | scripts/e2e-smoke-phase37.mjs (+ e2e-phase37-on*.mjs, fake-llm, fake-oidc, e2e-api-phase37.cjs, fake-github write API); e2e-smoke.mjs; e2e-smoke-phase2.mjs; full api jest | off a 34/34, c 20/20; on b d e f g 235/235; off2 9/9; smoke 85/85 and 201/201; api jest 166 suites / 2422 tests; tenant-isolation 1050/1050 | See the not-as-expected list below |

## Real defects found and fixed (selection; full lists in the area reports)
- Migration 0024: `remediation_current_user()` not executable by audit_app (every approval insert failed 42501).
- `schema_migrations` writable by audit_app (checksum tamper path); revoked in `apps/api/db/migrate.ts`.
- shared readiness: reason code depended on fact order; tie now deterministic.
- LLM redactor corrupted placeholders (nested SECRET); prompt-safety missed zero-width and bidi tricks; class-level `@Header` would not compile (new NoStoreInterceptor).
- Risky routes answered 403 or 409 instead of 503 while off (AI explain, github-write, Mode B gate); now 503.
- pr-body.ts raw U+2028 broke parsing; a `toASCII` import did not exist; live-container accepted IP literal 10.0.0.1; live-session heartbeat could hang; prompt ContextRef shape was rejected by the shared schema; sandbox-runner had 69 type errors.
- About 10 test defects (vitest imports in jest packages, wrong fixtures, unordered event assertion) fixed without weakening assertions.
- Found by the whole-repo and e2e runs (details in CONTRACT-CHANGES.md): duplicate `exports` in audits.module.ts broke `nest build` (TS1117); the LLM gateway had no real HTTP client (UnwiredHttpClient refused everything, so AI could never work with the flag on), now a fetch client limited to configured provider origins, no redirects, with timeout; API crashed at boot when started from apps/api (fix-templates dir resolved from cwd only); LoginGateModule was not imported (login gate inactive) and shared LoginResponseSchema lacked `mfa_enrolment_required`; GitHub write routes answered 503 internal_error or validated the body before the flag check (now 503 feature_disabled first, RemediationWriteEnabledGuard); remediation bundle was a corrupt ZIP (Buffer JSON-encoded, now StreamableFile); js-jwt-hardcoded-secret matched variables bound to literals (constant propagation off).
- Test-side fixes: 3 web SSR tests failed under the default vitest forks pool (set `pool: 'threads'`; root cause not isolated); check-no-mock-data and validate-fixtures scripts needed skip entries for spec-only `testing` dirs and the injection corpus; audits.service.spec hard-coded the Phase 2 module list (now uses IMPLEMENTED_MODULES and the deep profile, assertion strengthened).

## Security invariants checked by passing tests
Redaction before any provider call; budget hard stop; AI code writes only ai tables and no output key can carry severity, status or outcome; AI, Mode B, github-write and live routes answer 503 when off; apply without approval fails (service and DB trigger); live guard rejects unverified, private, loopback, link-local, metadata and rebinding targets; kill switches; advisory never passes without evidence (DB CHECK plus tests); readiness never ready with a failed or unassessed mandatory check; key rotation with wrong-org AAD and shredded tenant; no secret in notification payloads; every public table RLS ENABLE+FORCE with policies; no PUBLIC grants; SECURITY DEFINER functions have a fixed search_path.

## Not as expected / untested
- Billing off answers 404 `feature_disabled` by design (billing routes hide), not 503. The task brief expected 503; left as is.
- Network seams were replaced in the e2e API (SSO http client, notification DNS and webhook transport, live DNS and fetch ports) because production clients refuse loopback. SSRF rules, signing, guards and SQL are the real code. Webhook delivery-time DNS re-vetting in SafeHttpsWebhookClient is covered by unit specs only.
- Mode B and the sandbox never executed (flag off, correct). The e2e proves only the honest negative: without Mode B an outcome is never "verified". The positive "verified" path (tests passed) is untested.
- Legacy routes without PermissionGuard (for example GET /v1/projects) still serve an existing session of an un-enrolled member until it expires, even when the org requires two-factor (documented limit in docs/sso.md, not changed). Enforcement is on PermissionGuard routes and at login.
- AI_POLICY_PORT is unbound: the finish hook still enqueues ai-triage for orgs with AI off. The gateway blocks it and meters one zero-token `blocked_policy` row; no provider call.
- Fixtures were set up in SQL as the owner role (member placed in an org, project pinned to a fake commit, key and grant ageing with the immutability trigger disabled in one transaction).
- Web app not exercised in a real browser; audit speed varied from 1 to 10+ minutes per standard audit on this host; jest prints "worker process has failed to exit gracefully" for apps/api (open handle, tests pass).
- Scanner images: runtime user and `--help` flag checks only; no live scan. The in-container target regex accepts 127.0.0.1, so blocking loopback and private IPs rests on the host-side guard (unit-tested). Never run those images directly against a target.

## Open wiring items (still open after the runs)
- The `remediation-verify` queue producer was wired; never exercised against Redis in these runs.
- Module 01 still executes all rule folders (results are filtered); tree-sitter is not wired into the ai-triage job.
- Web pages not built: /settings/compliance only. Added 2026-12-07: T2 module pages (/security/auth, errors, reliability, ai-security, tests), Mode B pages (/sandbox, /sandbox/[runId]), /login/sso, /login/mfa, /login/mfa-enrol, support access (/settings/support-access and /log); web now 688 tests / 48 files, build OK.
- CI jobs `phase37-packages` and `ai-injection-corpus` and the per-folder Semgrep invocations are unverified; CI has never run on GitHub.
- Closed since the first write-up: the LoginGateModule import and the `mfa_enrolment_required` schema branch.

## Needs from the owner
Decisions: docs/OWNER-DECISIONS.md Part 5 and D-2026-33 to D-2026-45 (all Proposed). Then the items no local run can supply: real vendors (LLM with DPA/ZDR, KMS, email, Stripe test account, IdP), the independent sandbox escape test (G4) and external pen-test, legal review (G3, G5), a real-browser pass, and pushing to GitHub so CI runs for the first time. Docker Desktop also starts the owner's synora-* containers; none were touched.
