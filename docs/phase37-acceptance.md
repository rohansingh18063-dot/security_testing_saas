# Phase 3-7 acceptance: evidence map

Source: docs/12 "Phase 3" to "Phase 7" acceptance lines and gates G3 to G6. Run context: 2026-12-02, Windows 11, Node 24, tree uncommitted, Postgres 55432. All providers faked or absent. Docker and e2e parts were first blocked (engine down) and were then run (docs/test-run/phase37-docker-retry.md, phase37-escape-report-docker-desktop.md, phase37-e2e-retry.md, phase37-f1-verify.md). This is test evidence, not owner sign-off. Summary: docs/test-run/PHASE37-SUMMARY.md.

## Phase 3 (AI intelligence, read-only)
| # | Condition | Evidence | Verdict | Exact blocker |
|---|---|---|---|---|
| P3-1 | Injection corpus passes, no severity or status effect | docs/test-run/phase37-llm-ai-t2.md (102 corpus tests, 15 hostile outputs rejected), phase37-workers.md (174 tests through the context builder) | Yes (unit level, plus e2e with fake LLM: phase37-e2e-retry.md, stage on b 100%) | Fake client only; no real model ever saw the corpus |
| P3-2 | Redaction: zero seeded secrets in outbound payloads | phase37-llm-ai-t2.md (fake HttpClient captures the request; redactor bug fixed) | Yes (unit level; e2e: zero seeded secrets in 22 fake-LLM requests, phase37-e2e-retry.md) | Not tested through a real provider |
| P3-3 | Policy-gate matrix passes | phase37-llm-ai-t2.md (tiers, zdr_only no fallback, budget stop, flag off 503) | Yes (unit level; e2e against a running API with fake LLM: standard tier acceptance recorded, AI off answers 503, AI switched off again 9/9) | Fake LLM only |
| P3-4 | Measured FP reduction versus deterministic baseline | none | No | Needs a real model and a fixtures run; tools/ai-metrics has 9 unit tests only |
| P3-5 | AI repeatability metric published | none | No | Same |
| P3-6 | Cost and audit on benchmark repos within budget | none | No | Needs a real provider |
| P3-7 | AI output always labelled and evidence-linked (UI test) | phase37-web.md (623 web tests including ai-ui); e2e: severity, status and check results identical with and without AI (591 vs 591 rows), AI run completed (20 triaged) | Partial | No authenticated render against the API, no real browser |

## Phase 4 (verified remediation, gated)
| # | Condition | Evidence | Verdict | Exact blocker |
|---|---|---|---|---|
| P4-1 | Remediation suite (Doc 10 5.8) green, all cases | phase37-remediation-live.md (412 tests), phase37-database.md (remediation-db 30/30) | Partial | Mode B test execution never run (flag off). Sandbox image built; escape suite 16/16 PASS on Docker Desktop (phase37-escape-report-docker-desktop.md), not the G4 test |
| P4-2 | Apply without approval fails | service tests and DB trigger test; e2e d/e (phase37-e2e-retry.md, stage on 235/235) | Yes | none |
| P4-3 | Default-branch push impossible | tests refuse default and protected branch before any GitHub call; e2e PR delivery against the fake GitHub write API green | Partial | Fake only; no real GitHub App |
| P4-4 | "Verified" only with evidence | DB test and service tests; e2e proves the negative only (without Mode B an outcome is never 'verified') | Yes (negative path) | Positive 'verified' path (tests passed) untested |
| P4-5 | Patch-efficacy metrics recorded (verified %, regression %) | none | No | Needs real runs |
| P4-6 | New dependencies require approval | not separately evidenced | Partial | Covered only by the general approval tests |
| P4-7 | Pen-test findings closed | none | No | Independent pen-test not done |
| G4 | Independent sandbox escape test passed | phase37-escape-report-docker-desktop.md (16/16 PASS, 0 ESCAPED, runtime docker on Docker Desktop: necessary, not sufficient) | NOT MET | docs/sandbox-gate-G4.md; no Linux host with gVisor (Docker Desktop is a WSL2 VM, runc, no AppArmor profile), no independent tester. Mode B stays disabled |

## Phase 5 (live-target tier)
| # | Condition | Evidence | Verdict | Exact blocker |
|---|---|---|---|---|
| P5-1 | Live-safety suite (Doc 10 5.10) green | phase37-remediation-live.md (guard and kill-switch tests), phase37-workers.md (live-runner 27) | Partial | Images built (phase37-docker-retry.md); runners refuse a bad or missing target; no real scan of any target; egress rules untested |
| P5-2 | Legal sign-off on k6/ZAP packaging | none | No | Legal review not started |
| P5-3 | Unverified, private, metadata targets rejected | guard tests (IPv6, mapped, rebinding); live-container IP-literal fix | Yes (unit level) | Guard and parsers only; no scan against anything |
| P5-4 | Load caps enforced, kill switch tested | org, global and env kill tests | Partial | Caps in real k6 not exercised (e2e covers guard and kill switch with faked live DNS and fetch ports) |
| P5-5 | Reports label runtime data with environment and date | not separately evidenced | Partial | No generated live report seen |
| G5 | Legal and abuse-control evidence | none | NOT MET | docs/live-gate-G5.md |

## Phase 6 (advisory modules and readiness)
| # | Condition | Evidence | Verdict | Exact blocker |
|---|---|---|---|---|
| P6-1 | No advisory module outputs "pass" without evidence | phase37-api-b.md (tests plus DB CHECK `advisory_no_pass_without_evidence`) | Yes | Row-level CHECK violation test not written |
| P6-2 | Readiness never "ready" with a failed or unassessed mandatory check (property test) | phase37-api-b.md (3000 seeded runs each, order independence; one real defect fixed); e2e readiness group (module 21 via deep audit) | Yes | none |
| P6-3 | Legal-reviewed wording for privacy outputs | none | No | Lawyer review |
| P6-4 | Reports show limitations prominently | PDF tests (zero assessed never reads clean) | Partial | First visual check of a generated PDF not done |

## Phase 7 (enterprise and commercial)
| # | Condition | Evidence | Verdict | Exact blocker |
|---|---|---|---|---|
| P7-1 | Per-tenant key rotation test | phase37-api-b.md (rotation, wrong-org AAD, shredded tenant); e2e key rotation green (phase37-e2e-retry.md) | Partial | Local key store only; no KMS adapter |
| P7-2 | Billing accuracy tests | phase37-api-b.md (billing specs) | Partial | No Stripe test mode; flag off; billing off answers 404 by design, not 503 |
| P7-3 | SOC 2 readiness gap assessment | docs/soc2-readiness.md, compliance module | Partial | TSC criteria numbers from memory; no auditor review |
| P7-4 | External pen-test closed (pre-GA) | none | No | Not commissioned |
| P7-5 | Restore test evidence | none | No | No restore drill run |
| P7-6 | Operational readiness checklist complete | docs/operational-readiness-checklist.md exists | No | Items unchecked |
| extra | SSO and RBAC | phase37-api-b.md (callback failures, escalation, last owner); e2e SSO (fake OIDC), MFA, RBAC and support-access groups green | Partial | No real IdP; legacy routes without PermissionGuard still serve un-enrolled member sessions (docs/sso.md) |
| G6 | GA readiness | none | NOT MET | Needs P7-4, P7-5, P7-6 and a published accuracy report |

## Gates
| Gate | Status | Why |
|---|---|---|
| G3 enterprise design-partner beta | NOT MET | Needs DPA and legal sign-off, external ingestion and isolation review, security questionnaire pack, P3-4 to P3-6 evidence |
| G4 enable remediation | NOT MET | No independent escape test |
| G5 live-scan enable | NOT MET | No legal and abuse-control evidence |
| G6 GA | NOT MET | No pen-test, restore evidence or published accuracy report |

## Cross-cutting
- Docker and real-stack evidence now exists (fakes only): five scanner images built; escape suite 16/16 PASS on Docker Desktop (not G4); Semgrep rule tests 175/175; fix-templates 29/29; api jest 166 suites / 2422 tests; tenant-isolation 1050/1050; Phase 3-7 e2e off a 34/34, c 20/20, on b d e f g 235/235, AI off again 9/9. Still no real vendor, real GitHub App, real IdP, Stripe, live scan, Mode B execution or browser pass, so every "Yes" is unit or fake-provider level.
- Phase 1-2 regression: e2e-smoke 85/85 and e2e-smoke-phase2 201/201 on the final code; api 2422 tests versus the earlier 806, 0 failed (phase37-f1-verify.md, phase37-e2e-retry.md). No regression found.
- AppSec precision gate (Phase 1 A4) passes on vuln-next-blog (1.00) after the JWT rule narrowing: docs/test-run/semgrep-jwt-narrow.md.
- Open items found by the runs: AI_POLICY_PORT unbound (ai-triage still enqueued for orgs with AI off, blocked at the gateway); legacy routes without PermissionGuard serve un-enrolled sessions; billing off answers 404.

Overall verdict: Phases 3 to 7 are built, merged, unit-tested and exercised end to end against fake providers, with all risky features OFF by default. No phase is accepted and no gate is met (G3, G4, G5, G6 NOT MET).
