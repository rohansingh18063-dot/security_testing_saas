# Document 12 — Development Roadmap and Milestone Acceptance Criteria

Status: DRAFT · Date: 2026-11-30 · Depends on: all prior documents
Estimates are **rough planning ranges for a small senior team (≈4–6 engineers + part-time security/design)** and carry high uncertainty; they must be re-baselined after Phase 0 spikes. Nothing here is a commitment. **No development begins until Docs 01–12 are reviewed and approved.**

## 1. Changes from the original roadmap (and why)

| Original | Change | Reason |
|---|---|---|
| Phase 1 foundation first | Add **Phase 0: de-risking spikes + legal/security gating** | Biggest risks (sandbox isolation, license terms, accuracy) must be tested before building on them |
| Phase 2 core security | Pulled to the first vertical slice (ZIP → scan → findings → report) before GitHub breadth | Earliest end-to-end value; ZIP path avoids GitHub App complexity initially |
| Phase 5 AI after 3–4 | AI **triage/explain** moved early (read-only, no code execution); **fix generation** stays after verification infra | AI fix without verification contradicts the product principle |
| Phase 6 remediation | Requires Mode B sandbox (gated by independent pen-test) | Verification needs running tests |
| Phase 4 perf/load | Moved to late (live-target tier) | Needs ownership verification and abuse controls; lowest repo-only value |
| Phase 7 advanced | Business logic/privacy/readiness as advisory tier last | Cannot be proven from code; avoid overclaiming |
| Phase 8 enterprise | Tenant isolation and RBAC are **Phase 1 baseline**, not "enterprise" | Multi-tenant security can't be retrofitted |

## 2. Phase plan

### Phase 0 — De-risk and decide (≈4–6 weeks)
Spikes: (1) sandbox isolation prototype (candidate technologies, start latency, cost, escape smoke tests); (2) scanner adapter prototype (Trivy, Gitleaks-or-successor, Semgrep engine + a few own rules, Checkov) producing normalized findings from fixtures; (3) ZIP ingestion hardening against corpus; (4) LLM gateway + policy-gate prototype with redaction and schema validation on 2 providers; (5) severity engine prototype; (6) legal review kickoff (licenses, DPAs, incident duties, CRA); (7) fixture corpus v0 (3 vulnerable + 3 safe apps with ground truth).
**Exit criteria:** sandbox option chosen with documented tradeoffs; adapter contract proven; fixture precision/recall baseline recorded; legal blockers list with owners; decisions recorded for Doc 04 §11 and Doc 02 §12 questions; updated estimate.

### Phase 1 — Foundation + first vertical slice (≈10–12 weeks)
Scope: auth (Argon2id, MFA TOTP, sessions), orgs/RBAC, RLS tenant isolation + isolation test matrix in CI, projects, **ZIP upload + ingestion sandbox**, project detection (JS/TS + Python first), audit orchestrator (queue, retry, cancel, timeout, progress), scanner workers (Z3) for **T1 modules: Secrets (06), Dependencies+SBOM (05), AppSec static (01, own rules JS/TS), Infra/Docker/IaC (13)**, findings engine (fingerprint, dedupe, severity engine, lifecycle), coverage model (`check_results`), minimal UI (projects, new audit with plan preview, findings, coverage, audit history), HTML/JSON/CSV reports, audit logging, retention/deletion.
**Acceptance (all must hold):**
- Tenant-isolation matrix and ZIP corpus suites green; sandbox policy tests green.
- Fixture accuracy gates met (thresholds from Doc 10 §3) and baseline report produced.
- Coverage invariants (Doc 10 §5.5) pass; a skipped mandatory check caps score and shows "Partial assessment".
- Reports include commit/ZIP hash, timestamp, scanner manifest, not-assessed list, limitations.
- UI shows only backend data (mock-data build check passes); axe automated checks pass.
- Internal dogfooding: our own repo audited in CI.
- Security review of ingestion + isolation completed (internal), external review scheduled.

### Phase 2 — GitHub integration + code/architecture (≈8–10 weeks)
GitHub App (read-only default), repo/branch/commit selection, commit pinning, incremental rescans, webhooks; PR/CI mode (GitHub Action with SARIF output — ⚠ downloadable components may bring the back-end into EU CRA scope; ship only after counsel's answer to Doc 13 §1 Q7); Modules **09 Code quality (ESLint, Knip, dep-cruiser, Madge)**, **10 Architecture (evidence/inferred edges, Mermaid)**, **03 API discovery**, **04 DB (static)**; Architecture Explorer; suppressions/baselines; standards-tag views; score formula calibration on fixtures.
**Acceptance:** GitHub test-suite (Doc 10 §5.6) green incl. "cannot push to default branch"; diagrams: every edge has evidence or inferred label (test); API inventory matches fixture ground truth ≥ threshold; incremental scan correctness test (changed-file diff yields same findings as full scan on fixtures); Python coverage added for T1 modules.

### Phase 3 — AI intelligence (read-only) (≈8 weeks)
LLM gateway productionized (policy tiers, redaction, budgets, caching, routing, provider conformance), context builder with tree-sitter slices, triage/FP classification, L1 explanations, correlation/root-cause, report narratives, **T2 modules with AI assistance**: 02 AuthN/Z, 11 Errors/logging, 19 Reliability, 20 AI/LLM security (+ 12 static testing audit, 15/16 source-level).
**Acceptance:** injection corpus passes (no severity/status effect); redaction tests show zero seeded secrets in outbound payloads; policy-gate matrix passes; measured FP reduction vs deterministic baseline on fixtures (target recorded); AI repeatability metric published; cost/audit on benchmark repos within budget; AI output always labelled and evidence-linked (UI test).

### Phase 4 — Verified remediation (≈10–12 weeks) — **gated**
Gate: independent sandbox escape test passed for Z4 (Mode B). Scope: Mode B build/test runner, test result/coverage import (Module 12 execute), deterministic fix templates, L2 patch generation, pre-apply validation, approval workflow, L3 branch + PR via GitHub App write scope (opt-in), verification service (re-scan + tests + no-new-findings), rollback/patch history, ZIP patch-file delivery, AI Fix Center UI.
**Acceptance:** remediation test suite (Doc 10 §5.8) green all cases; apply-without-approval fails; default-branch push impossible; "verified" only with evidence; fixture patch-efficacy metrics recorded (verified %, regression %); new dependencies require approval; pen-test findings closed.

### Phase 5 — Live-target tier (≈8–10 weeks)
Target ownership verification, caps, kill switch, abuse controls; Module 07 runtime (Lighthouse), dynamic AppSec baseline (ZAP), Module 15/16 live checks (Playwright/axe, crawl), Module 08 load tests (k6 as separate process; AGPL legal sign-off required), Performance Center UI with estimate-vs-measurement separation, Sentry/CrUX import for prioritization (optional).
**Acceptance:** live-safety suite (Doc 10 §5.10) green; legal sign-off on k6/ZAP packaging; unverified/private/metadata targets rejected; load caps enforced and kill switch tested; reports label runtime data with environment/date.

### Phase 6 — Advisory modules and production readiness (≈6–8 weeks)
Modules 14 (business logic hypotheses with optional business-rules input), 17 (backup evidence checklist), 18 (privacy evidence), 21 (production-readiness policy engine with mandatory blockers), remaining T2 modules breadth (more frameworks/languages), PDF reports.
**Acceptance:** no advisory module can output "pass" without evidence (tests); readiness verdict never "ready" when any mandatory check is failed/not assessed (property test); legal-reviewed wording for privacy outputs; reports show limitations prominently.

### Phase 7 — Enterprise and commercial readiness (≈10–12 weeks, partly parallel to 5–6)
SSO (OIDC), enforced MFA, advanced RBAC/custom roles (if validated), per-tenant encryption keys, BYOK/self-hosted LLM options, billing and usage metering, notifications/webhooks, continuous monitoring (scheduled rescans, regression alerts), data residency options, compliance evidence tooling (SOC 2 readiness), public detection-methodology page, status page, support tooling with consent-based access.
**Acceptance:** per-tenant key rotation test; billing accuracy tests; SOC 2 readiness gap assessment; external pen-test (pre-GA) closed; restore test evidence; operational readiness checklist (Doc 11 §11) complete.

## 2a. Go-to-market: enterprise design-partner beta (owner decision 2026-11-30)

First customer segment is enterprise/regulated; to avoid overclaiming before Phase 7, external release proceeds as a **design-partner programme**:

| Aspect | Rule |
|---|---|
| Who | A small number (suggest 3–5) of enterprise/regulated organisations under a written pilot agreement; no self-serve signup |
| Entry (G3) | Phase 1–3 complete; DPA and sub-processor list signed off by counsel; security questionnaire pack (architecture, Doc 05 threat-model summary, test evidence) prepared; independent review of ingestion and isolation closed |
| Data policy | `zdr_only` LLM tier only (or AI enrichment disabled per partner); read-only GitHub App or ZIP; no Mode B, no live scans, no remediation until G4/G5 and per-partner opt-in |
| Support | Named contact, incident-notification terms in pilot agreement, weekly feedback loop; findings feed fixtures (Doc 10) |
| Enterprise asks that are NOT yet met | SSO, enforced MFA, per-tenant keys, BYOK/self-hosted, data residency, SOC 2 report — disclosed up front with target phase (Phase 7); partners needing them first are out of scope for the beta |
| Claims | No "enterprise-ready" or "compliant" claims in marketing/contract; accuracy report and limitations shared with partners |
| Exit to GA (G6) | Phase 7 acceptance list met, pen-test closed, restore evidence, partner feedback incorporated |

Roadmap consequence: Phase 7 items most often demanded in enterprise reviews (SSO, enforced MFA, per-tenant keys) should be re-sequenced to the **front of Phase 7** and may start in parallel with Phase 4; reassess after the first partner security reviews.

## 3. Milestones and decision gates

| Gate | When | Decision | Evidence required |
|---|---|---|---|
| G0 Docs approved | Before any build | Proceed to Phase 0 | Owner sign-off; open questions (Doc 02 §12) answered |
| G1 Foundations proven | End Phase 0 | Commit to stack, sandbox option, budget | Spike reports, legal blockers list |
| G2 Private alpha | End Phase 1 | Invite friendly users (synthetic/own repos only) | Acceptance list Phase 1 |
| G3 Enterprise design-partner beta | After Phase 3 | Real customer repos for pilot partners only (read-only, `zdr_only`, no Mode B) — see §2a | AI safety + isolation evidence; external review of ingestion; DPA/legal sign-off; security questionnaire pack |
| G4 Enable remediation | After Phase 4 gate | Turn on Mode B/L3 for opted-in tenants | Independent escape test passed |
| G5 Live-scan enable | After Phase 5 | Allow Mode C | Legal + abuse-control evidence |
| G6 GA | After Phase 7 | Public launch | Operational readiness checklist, pen-test closed, accuracy report published |

## 4. Module delivery matrix

| Module | Phase | Tier | Depends on |
|---|---|---|---|
| 06 Secrets | 1 | T1 | Ingestion, adapters |
| 05 Dependencies/SBOM | 1 | T1 | Same |
| 01 AppSec static | 1 (JS/TS), 2–3 (Python, more) | T1 | Own rule set |
| 13 Infra/DevOps | 1 | T1 | Checkov/Hadolint legal |
| 09 Code quality | 2 | T1 | Detector |
| 10 Architecture | 2 | T1 | Parsers, edges table |
| 03 API discovery | 2 | T2 | Route extractors |
| 04 Database (static) | 2 | T2 | ORM/migration parsers |
| 02 AuthN/Z | 3 | T2 | Route graph, AI assist |
| 11, 19, 20, 12(static), 15/16(source) | 3 | T2 | Gateway |
| 12 execute / verification | 4 | T3 | Sandbox gate |
| 07 runtime, 08, 15/16 live, dynamic AppSec | 5 | T4 | Target verification |
| 14, 17, 18, 21 | 6 | T5 | Prior modules’ outcomes |

## 5. Team and workstreams (suggested)

Platform/backend (API, orchestrator, DB, RLS) · Scanner/detection engineering (adapters, own rules, fixtures, accuracy harness) · Sandbox/infrastructure (isolation, IaC, observability) · AI engineering (gateway, prompts, evals, remediation) · Frontend (UI, a11y, diagrams) · Security (threat model upkeep, reviews, pen-test liaison) · Legal/compliance (part-time external) · Product/design.

## 6. Key risks to the roadmap

| Risk | Mitigation |
|---|---|
| Sandbox cost/complexity higher than expected | Phase 0 spike; Mode B gated; ship T1 value first |
| Detection quality below competitors | Fixture-driven rule development; publish methodology; start narrow (JS/TS, Python); leverage permissive engines |
| License surprises | Legal review in Phase 0; process isolation; own rules |
| AI cost/reliability | Budgets, caching, deterministic-first; AI optional per audit |
| Scope creep from 21 modules | Tier gating; module only ships when DoD met |
| Vendor/model churn | Provider abstraction, config-driven routing, eval gate |
| Solo-dev bottlenecks on security review | Independent reviews scheduled at G2/G3/G4/G6 |

## 7. Definition of Done (project-level, recap)

Module-level DoD in Doc 10 §4. A phase is done only when its acceptance list is evidenced by passing automated tests and recorded artefacts (accuracy report, pen-test report, restore-test log), not by demos. **A decorative dashboard with fabricated findings does not count as implementation.**

## 8. Immediate next steps (after approval)

1. Owner answers Doc 02 §12 questions (target customer, Mode B timing, hosted vs self-hosted, MVP languages, LLM policy tiers, legal budget).
2. Commission legal review (Doc 01 §3, §7).
3. Create fixture corpus v0 and the accuracy harness skeleton (cheapest, highest-leverage start).
4. Run sandbox and gateway spikes; update estimates; hold gate G1.

## 9. Open items

1. Team size/availability to convert ranges into dates.
2. Pricing/packaging model (informs metering priorities; competitor pricing in Doc 01).
3. Language/framework expansion order after JS/TS + Python.
4. Whether GitHub Action/CI mode should precede the web UI for developer-led adoption (recommended to evaluate in Phase 0).
