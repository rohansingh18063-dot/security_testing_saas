# Phase 3-7 e2e retry (2026-12-02)

Progress log, one line appended per step.

- STEP 1 DONE: LoginGateModule imported once in AppModule; shared LoginResponseSchema got the `mfa_enrolment_required` branch (shared rebuilt, mfa-api test 4/4). The 5 vitest-under-jest specs no longer import vitest (grep clean; they ran in the full jest run). Boot with NONE of the new env: OK on :4000 and :4001, no import cycle (Billing/Audits/Monitoring resolve). Boot bug fixed: fix-templates dir was resolved from cwd only (API crashed when started from apps/api) -> now falls back to the repo root. Real gap closed: LLM gateway had no real HTTP client (UnwiredHttpClient refuses everything) -> apps/api/src/llm/providers/fetch-http-client.ts (egress allow-list = configured provider origins, no redirects, timeout) wired in AppModule. tsc clean.
- STEP 2 DONE: full api jest `--runInBand`: 166 suites, 2421 tests, 0 failed (run before the later small edits in step 3; rerun listed at the end).
- STEP 3 IN PROGRESS: stage off (group a, c) run once: first run had 3 real failures in group a (github write routes: feature_disabled 503 was turned into internal_error by the filter, and body validation ran before the flag check) -> fixed (SAFE_503 entry + RemediationWriteEnabledGuard). Re-run pending. Groups b, d, e, f, g (stage on) not run yet.
- STEP 3 contract changes logged in docs/test-run/CONTRACT-CHANGES.md.
- STEP 4 PARTIAL: e2e-smoke.mjs 85/85 and e2e-smoke-phase2.mjs 201/201 passed on the current code (before the group-a fixes); final re-run pending.
- STEP 3 note: wrote fake-llm/fake-oidc/e2e-api-phase37.cjs/e2e-phase37-on.mjs (section b written, not yet run); fake-github extended with write API.
- STEP 3 note: stage off re-run found the SAFE_503 edit had not been applied (guard fix worked: 503 before validation, but code was internal_error); applied via Edit, rebuild + re-run pending.
- STEP 3 note: stage-on sections b (AI) and d/e (remediation, live) written in scripts/e2e-phase37-on.mjs and e2e-phase37-on-d.mjs (not yet run); f/g next.
- STEP 3: stage off (groups a, c) first run: 54 checks, 50 pass, 4 fail (all one real bug: write routes answered 503 internal_error instead of feature_disabled; fixed in http-exception.filter.ts SAFE_503, rebuild + re-run pending). Groups c: all 5 T2 modules completed on express, flask, next fixtures. Sections f/g written (scripts/e2e-phase37-on-fg.mjs).
- STEP 3 group a (stage off, after fixes): 34/34 pass. Group c (first run, all passing): 20 checks; modules 02/11/19/20/12 completed on vuln-express-shop, vuln-flask-notes, safe-next-blog. Stage off total across runs: a 34/34, c 20/20.
- STEP 3: stage on stack started (API via e2e-api-phase37.cjs with all flags, fake LLM https :4520, fake OIDC :4530, fake GitHub write API, workers with AI on). Running group b.
- STEP 3 group b: first run exposed 2 SCRIPT defects (GET /v1/me shape; member fixture needs the last-owner trigger disabled inside one fixture transaction); fixed, group b re-run in progress.
- STEP 3 group b second run: 28/32 pass; remaining failures were script defects (audits/:id/findings returns audit_findings rows, not the promoted finding ids; ai_triage_runs.counts is jsonb). Core results already green: standard tier acceptance recorded, redaction (zero seeded secrets in 22 fake-LLM requests), severity/status/check results (591 vs 591 rows) identical with and without AI, AI run completed (20 triaged). Fixed script; full on-stage run (b d e f g) started.
- STEP 3 first full stage-on run (b d e f g): b 100% (28+ checks), d mostly green, e/f/g exposed 1 REAL bug (remediation bundle: Nest JSON-encodes a bare Buffer -> corrupt ZIP; now StreamableFile) plus script defects (.test hostnames are rejected as internal names by design, readiness needs module 21 -> deep audit, mfa-enrol needs the CSRF cookie, table/column names, live runKind). Rebuilding API and re-running.
- STEP 3 stage-on full run #2: 214 checks, 190 pass, 24 fail. Real defect confirmed fixed (ZIP bundle now a valid zip: manifest.json, patches/*.patch, README). All remaining failures were test-side (fake GitHub PR response lacked head.sha, live target response nesting, TOTP single-use per step, wrong table). Fixed; run #3 started.
- STEP 3 stage-on run #3: 199 checks, 188 pass, 11 fail, all test-side (live tid ordering, BYOK provider enum, destination response shape, monitoring floor 1440 min). PR delivery, bundle, MFA, SSO, RBAC, support groups green. Run #4 started.
- STEP 3 stage-on run #4: 188 checks, 184 pass, 4 fail (test side: key aging needs the immutability trigger disabled in a fixture, guard answers 200 with decision refuse). Run #5 started.
- STEP 3 stage-on run #5: 192 checks, 191 pass, 1 fail (test: table name tenant_secrets). Groups b d e f up to key rotation green. Run #6 started to cover webhook, monitoring, support access, public pages.
- STEP 3 stage-on run #6: 230 checks, 229 pass, 1 fail (test: support grant expiry needs a fixture that bypasses the immutability trigger). Run #7 started.
- STEP 3 stage-on run #7: 235 checks, 234 pass, 1 fail (test: shared fake LLM log held a request from the previous run's monitoring rescan; check made per-org via llm_calls). Final stage-on run started.
- STEP 3 stage-on run #8: 235 checks, 234 pass; the 1 failure was my assertion (the gateway meters a zero-token blocked_policy row for an org that has AI off; no provider call). Assertion corrected; clean run #9 started. Note for owner: AI_POLICY_PORT is not bound, so the finish hook still enqueues an ai-triage job for orgs with AI off (the gateway blocks it and meters one blocked row).
- STEP 3 stage-on run #9 (final): 235 checks, 235 pass, 0 fail (groups b d e f g). Log .cache/logs/p37-on-final2.log.
- STEP 3: off2 first try failed only because the owner has 2FA after group g (test needs the TOTP secret); script now saves it. Driver .cache/p37/run-on-then-off2.sh runs the final on stage again and then off2.
- STEP 3 DONE: stage on (final, with saved TOTP): 235/235; stage off2 (AI switched off again): 9/9. Totals: off a 34/34, off c 20/20 (first run), on b/d/e/f/g 235/235, off2 9/9.
- STEP 4 DONE: e2e-smoke.mjs 85/85 and e2e-smoke-phase2.mjs 201/201 on the final code (new fake-github with write API running). Logs p37-smoke1b.log, p37-smoke2b.log.
- STEP 2 re-run on the final code: api tsc clean; full api jest --runInBand: 166 suites, 2422 tests, 0 failed; tests/tenant-isolation: 19 files, 1050/1050; web `tsc --noEmit` clean. All my processes stopped (API :4000/:4001, workers, fake GitHub, fake LLM, fake OIDC). Docker services left running.

## Final status per step
| Step | Status |
|---|---|
| 1 wiring | LoginGateModule imported; `mfa_enrolment_required` added to shared LoginResponseSchema; 5 vitest-under-jest specs run under jest (no weakened assertions); API boots with none of the new env; no Billing/Audits/Monitoring cycle; fix-templates path bug, missing LLM HTTP client, write-flag 503 handling and ZIP bundle encoding fixed (see CONTRACT-CHANGES.md) |
| 2 jest/tsc | 166 suites / 2422 tests pass, tsc clean, tenant-isolation 1050/1050 |
| 3 phase37 e2e | off: a 34/34, c 20/20; on (b d e f g): 235/235; off2: 9/9. scripts/e2e-smoke-phase37.mjs (+ e2e-phase37-on*.mjs, fake-llm, fake-oidc, e2e-api-phase37.cjs, fake-github write API) |
| 4 smokes | e2e-smoke 85/85, e2e-smoke-phase2 201/201 |

## Honest limits / open items
- Billing off answers 404 `feature_disabled` by design (billing routes hide), not 503; the brief expected 503. Left as is.
- Mode B/sandbox never executed (flag off, correct); 'verified' needs tests, so the e2e proves the honest negative: without Mode B the outcome is never 'verified'. Positive 'verified' path (tests passed) is untested.
- The e2e API is the compiled AppModule with 4 network seams replaced (SSO http client, notification DNS + webhook transport, live DNS + fetch ports) because production clients refuse loopback; SSRF rules, signing, guards and SQL are the real code. Webhook delivery-time DNS re-vetting inside SafeHttpsWebhookClient is covered by unit specs only.
- Fixtures done in SQL as the owner role (documented in the script): member placed in an org (no invite flow), project converted to a GitHub project pinned to a fake commit, key/grant ageing with the immutability trigger disabled in one transaction.
- Required two-factor is enforced on PermissionGuard routes and at login; legacy routes without PermissionGuard (e.g. GET /v1/projects) still serve an existing session of an un-enrolled member until it expires (documented limit in docs/sso.md, not changed).
- AI_POLICY_PORT is unbound: the finish hook still enqueues ai-triage for orgs with AI off; the gateway blocks it and meters one zero-token blocked_policy row.
- Web pages and the web app were not exercised in a browser; audit speed on this host varied from 1 to 10+ minutes per standard audit.
- Module 01 still runs all rule folders; CI jobs unverified on GitHub.
