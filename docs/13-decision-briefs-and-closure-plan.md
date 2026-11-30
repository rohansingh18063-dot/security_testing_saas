# Document 13 — Decision Briefs and Closure Plan for Open Items

Status: v1.0 · Date: 2026-11-30 · Purpose: every item that the documentation could not close by itself (because it needs a lawyer, an independent reviewer, real data, or an owner decision) has a ready-to-use brief here with a recommendation, so nothing is left as a blank.
Labels: **[RECOMMENDATION]** = our proposal, not yet decided; **[OWNER DECISION]** = needs sign-off; **[EXTERNAL]** = must be done by a third party.

| Open item (Doc 00 §4) | Section | Closes when |
|---|---|---|
| O1 Legal review | §1 | Counsel memo received and decisions recorded |
| O2 Sandbox tech + escape test | §2, §3 | Evaluation matrix filled; external escape test passed |
| O3 Threat-model review | §3 | External review report received; Doc 05 updated |
| O4 Gateway build vs adopt | §4 | Owner signs recommendation |
| O5 Cloud vendor/region | §5 | Owner signs recommendation |
| O6 Calibration of provisional numbers | §8 | Phase 0/1 calibration report produced |
| O7 OpenAPI lint + diagrams | — | **Closed 2026-11-30** (lint: valid, 0 errors; all 8 Mermaid diagrams render with Mermaid 11.4.1 after one fix in Doc 04) |
| O8 Unverified research facts | §9 | Round-2 verification appended to addendum 01f; residuals listed there |
| O9 Pricing/packaging | §6 | Owner signs recommendation |
| O10 Team size | §7 | Owner confirms staffing |

---

## 1. Legal review brief [EXTERNAL] — for counsel

**Goal:** confirm we may lawfully build, host and sell the platform as specified, and identify contract terms needed for the design-partner beta.

**Materials to give counsel:** Doc 01 §3 and Appx A–B (tool licenses), addenda 01e/01f, Doc 04 §2 (how tools are run), Doc 05 §4.8, Doc 08 §8 (LLM vendors), Doc 12 §2a (design-partner programme).

**Questions (answer each in writing):**
1. **Copyleft tools run as separate unmodified processes inside our hosted service** — Hadolint (GPL-3.0), Renovate (AGPL-3.0), k6 (AGPL-3.0): any obligations triggered by network use (AGPL §13) when users interact with our service but not with the tool directly? Is container-image redistribution to our own infrastructure "conveying"?
2. **Semgrep:** confirm the CE engine (LGPL-2.1) can be used in a commercial SaaS; confirm Semgrep-maintained rules cannot; review candidate permissively licensed community rule repos before we import any rules (file-level license check).
3. **CodeQL:** confirm it cannot be offered in our hosted service; is a customer-supplied GitHub Advanced Security integration (customer runs CodeQL, we import SARIF) acceptable?
4. **LLM vendors:** review Anthropic, OpenAI and Google (Vertex AI) commercial terms, DPAs and zero-data-retention agreements; can we act as a processor sending customer source code to them as sub-processors; what must be disclosed in our sub-processor list.
5. **Our customer contracts:** template ToS, DPA (we are processor), pilot agreement for design partners, acceptable-use policy for live scanning (authorization attestation wording, liability for scans against targets the customer claims to own).
6. **GDPR:** processor obligations (Art. 28), security (Art. 32), breach-notification support (Art. 33, 72-hour controller duty) — what our contracts and runbooks must say; international transfer mechanism for chosen cloud region and LLM vendors.
7. **EU Cyber Resilience Act (Regulation (EU) 2024/2847):** is our pure-SaaS platform in scope; are any downloadable components (e.g., a future GitHub Action/CLI) "products with digital elements"; obligations and dates (reporting from 2026-09-11, main obligations from 2027-12-11). *Research context (round 2, non-binding):* the Commission FAQ and guidance C/2026/6013 indicate a browser-only SaaS is not in scope, but a CLI, IDE plugin, CI action or self-hosted agent is a product and its back-end may count as remote data processing. **Product impact:** the planned GitHub Action / CI mode (Doc 02 §5.10, Doc 12 Phase 2) may bring the platform's back-end into CRA scope — counsel to advise before that component ships.
8. **Product claims:** review marketing/report wording ("assessed scope", "not a compliance certification", privacy module outputs) to avoid misrepresentation.
9. **Security research liability:** dynamic testing and load testing of customer targets — required authorizations and safe-harbour wording.

**Deliverable from counsel:** a memo with a yes/no/conditions answer per question, required contract templates, and a list of must-change items in our docs.
**Timing:** start in Phase 0 (Doc 12); must complete before gate G3 (design-partner beta).
**Owner:** [OWNER DECISION — assign a person and budget].

---

## 2. Sandbox technology evaluation plan [RECOMMENDATION]

**Goal:** choose the isolation technology for Zones Z2–Z5 (Doc 04 §4) on evidence, not preference.

**Candidates to evaluate (all real, actively used approaches; versions to be pinned at test time):** (a) user-space kernel container runtime (e.g., gVisor), (b) lightweight-VM container runtime (e.g., Kata Containers), (c) microVMs (e.g., Firecracker) managed by our orchestrator, (d) one disposable VM per job (baseline).

**Scoring matrix (fill in during Phase 0):**

| Criterion | Weight | How measured | a | b | c | d |
|---|---|---|---|---|---|---|
| Isolation strength (kernel attack surface, escape history) | 30 | Literature review + escape smoke tests | | | | |
| Job start latency (p50/p95) | 15 | Benchmark 100 cold starts | | | | |
| Cost per job-minute at target load | 15 | Cloud pricing × measured density | | | | |
| Egress control and metadata blocking | 10 | Probe tests (Doc 10 §5.3) | | | | |
| Compatibility (scanners, language toolchains, Docker-in-sandbox needs) | 10 | Run full T1 scanner set + fixture builds | | | | |
| Operability by a small team | 10 | Setup effort, upgrades, observability | | | | |
| Hosting availability on shortlisted clouds | 10 | Provider support for nested virt/runtime class | | | | |

**Decision rule:** Mode B (Z4) requires a VM-grade boundary (b, c or d); Z3 may use (a) if it scores well. Record the decision in Doc 04 §11 and Doc 00 §3.

---

## 3. Independent security review and escape-test brief [EXTERNAL]

**Engagement 1 — Threat-model and architecture review (Phase 0–1):**
Scope: Doc 04, Doc 05, Doc 06 §4 (RLS), Doc 08 §2–§3 (LLM gateway, injection model). Deliverables: missed threats, control gaps, prioritised recommendations, re-review of fixes. Reviewer profile: application-security architect with multi-tenant SaaS and container-isolation experience.

**Engagement 2 — Sandbox escape and ingestion test (before gate G4):**
Scope: ingestion sandbox (malicious archives), scan workers (crafted inputs against scanners), build/test sandbox (arbitrary code execution attempting escape, egress, metadata access, cross-job persistence, resource exhaustion). Rules of engagement: staging only, synthetic data. Pass criteria: no escape, no cross-tenant access, no egress outside allowlist, limits enforced; all High/Critical findings fixed and retested.

**Engagement 3 — Full application penetration test (before GA, gate G6):** web app, API (tenant isolation, authz), GitHub App flows, remediation flow, live-scan abuse controls.

**Owner:** [OWNER DECISION — select vendor and budget].

---

## 4. LLM gateway: build vs adopt [RECOMMENDATION → OWNER DECISION]

**Recommendation: build a thin in-house gateway; use official provider SDKs inside adapters; do not route customer code through a third-party proxy product.**

| Factor | Build (thin) | Adopt open-source proxy | Adopt hosted proxy service |
|---|---|---|---|
| Sees customer code | Only our code | Third-party code in our trust boundary (must be audited) | **Additional sub-processor** — conflicts with `zdr_only` positioning |
| Policy gate, redaction, feature-aware ZDR rules (Doc 08 §8) | Exactly as specified | Needs customisation | Limited control |
| Effort | Moderate (adapters + policy + metering) | Lower initially, higher to secure/customise | Lowest |
| Supply-chain risk | Low | Medium (large dependency) | Vendor risk |

Rationale: the gateway is security-critical (Doc 05 T07–T09), small in scope (4 adapters, one interface — Doc 08 §2.2), and its rules are product-specific. Revisit if provider count grows beyond ~5.

---

## 5. Cloud vendor and region [RECOMMENDATION → OWNER DECISION]

**Recommendation:** choose one major cloud provider that (1) supports the sandbox option selected in §2 (nested virtualisation or required runtime), (2) offers managed PostgreSQL with point-in-time recovery, KMS, private networking and object storage with SSE-KMS, (3) offers a regulated-industry compliance programme your design partners will ask about, and (4) can host an enterprise-grade LLM endpoint in-region if a partner requires it (e.g., a cloud-hosted model service with documented data controls).

**Region:** pick the region of the first design partners. If they are EU-based, start in an EU region to simplify GDPR transfer questions (counsel to confirm, §1 Q6); keep `organizations.data_region` (Doc 06) so a second region can be added.

**Decision procedure:** shortlist 2 providers → run the §2 sandbox benchmark on both → compare cost and compliance evidence → record in Doc 04 §11 and Doc 11 §12.

---

## 6. Pricing and packaging proposal [RECOMMENDATION → OWNER DECISION]

Research context (Doc 01): incumbents price per contributor, per LOC, or by credits; several do not publish prices. No market price points are asserted here.

**Design-partner beta (G3–G6):** fixed pilot fee or free pilot in exchange for feedback, case-study rights and a defined term; capped scan volume; `zdr_only`; no SLA beyond best effort; terms in the pilot agreement (§1 Q5).

**After GA — proposed structure:**

| Component | Basis | Why |
|---|---|---|
| Platform fee per organisation | Tier (Team / Business / Enterprise) | Predictable; covers SSO, RBAC, retention, audit log by tier |
| Scan capacity | Active projects + LOC band per month | Tracks our compute cost (Doc 06 `usage_records`) better than contributor count |
| AI usage | Included allowance, then metered at cost-plus; BYOK tenants pay their provider directly | AI cost varies widely by repo; avoids hidden margin squeeze |
| Live-target and Mode B minutes | Add-on, metered | Highest-cost, highest-risk features; explicit opt-in |
| Enterprise | Annual contract: per-tenant keys, data residency, SLA, dedicated support | Matches regulated buyers |

**Guardrails:** no feature that weakens safety (e.g., verification) is reserved for higher tiers; coverage/"not assessed" reporting is in every tier.

---

## 7. Team plan [RECOMMENDATION → OWNER DECISION]

| Role | Phase 0–1 | Phase 2–4 | Phase 5–7 |
|---|---|---|---|
| Tech lead / architect | 1 | 1 | 1 |
| Backend/platform engineers | 1–2 | 2 | 2 |
| Detection/scanner engineer (rules, fixtures, accuracy) | 1 | 1–2 | 2 |
| Infrastructure/sandbox engineer | 1 | 1 | 1 |
| AI engineer | 0.5 | 1 | 1 |
| Frontend engineer | 0.5 | 1 | 1 |
| Security engineer (internal reviews, threat model upkeep) | 0.5 | 0.5–1 | 1 |
| Product/design | 0.5 | 0.5–1 | 1 |
| Legal/compliance (external, part-time) | as needed | as needed | as needed |

Minimum viable team for Phases 0–1: ~5–6 FTE. Doc 12 estimates assume this; with fewer people, extend phases proportionally rather than cutting gates.

---

## 8. Calibration plan for provisional numbers

Every provisional number in the docs, how it will be set, with what data, and when.

| Number | Where | Calibration method | Data | When |
|---|---|---|---|---|
| Severity rubric weights / adjustments (EPSS, KEV, reachability) | Doc 03 §0.1 | Compare computed severity with expert-labelled fixture findings; tune to minimise disagreement | Fixture corpus ground truth (Doc 10 §2) | Phase 1 |
| Score weights (25/10/3/1/0) and confidence factors | Doc 09 §3 | Sensitivity analysis on fixture audits; review by security lead; publish formula version | Fixture + design-partner audits | Phase 1, revisit Phase 3 |
| Coverage threshold for showing a score (80%) | Doc 09 §3 | Check that scores shown at the threshold are stable across re-runs | Fixture audits | Phase 1 |
| Rule admission thresholds (precision ≥ 0.8, safe-fixture FP ≤ 5%) | Doc 10 §3 | Baseline run, then set per rule family | Accuracy harness | Phase 0 baseline, Phase 1 final |
| Quick-scan time target (≤10 min p90, 50k LOC) | Doc 02 §8, Doc 10 §5.12 | Benchmark on fixtures and open-source repos | Benchmark repos | Phase 1 |
| API p95 < 500 ms, availability 99.9% | Doc 02 §8, Doc 11 §7 | Load test staging; observe 30 days of beta | Staging + beta telemetry | Phase 3 onward |
| Rate limits | Doc 07 §1 | Observed usage percentiles × headroom | Beta usage | Phase 3 |
| RPO 5 min / RTO 4 h | Doc 11 §8 | Restore drills | Restore-test logs | Before G3 |
| LLM budgets per audit | Doc 08 §6 | Tokens/audit on benchmark repos per profile | `llm_calls` metering | Phase 3 |
| Vulnerability SLA (Critical 7 d, High 30 d) | Doc 11 §9 | Confirm with security lead and partner contracts | — | Before G3 |
| Phase durations | Doc 12 | Re-estimate after Phase 0 spikes | Spike results, team size | End of Phase 0 (G1) |

Outputs: a "Calibration report v1" stored with the docs; each changed number updated in its source document with the calibration date.

---

## 9. Residual unverified facts

Round-2 verification results are appended to `01-research-parts/01f-verification-vendors.md` (section "Round 2 verification"). Any fact still unverified after round 2 is listed there and must not be used in customer-facing material until confirmed.

---

## 10. Decision record template

```
Decision ID: D-YYYY-NN
Date:
Decision:
Options considered:
Evidence (links to docs/spikes/reports):
Decided by:
Consequences / docs to update:
Review date:
```
