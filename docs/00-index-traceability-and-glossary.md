# Documentation Package — Index, Traceability Matrix, Decision Log, Glossary

Date: 2026-11-30

## 0. Completion status

**✅ DOCUMENTATION PACKAGE COMPLETE (v1.0 draft, pending owner review and approval).**
All 12 deliverables in the brief (Documents 01–12) plus this index have been written, cross-checked for consistency, and updated with the owner's decisions. The OpenAPI seed in Doc 07 was linted (valid, 0 errors). Standards and vendor facts were re-verified where official sources allowed (addenda `01-research-parts/01e` and `01f`).

**What "complete" means:** the planning/specification phase is finished. It does **not** mean the product is built, the plans are legally cleared, or the research is exhaustive. No application code exists; development begins only after review and approval (gate G0, Doc 12).

**Coverage of open items:** every remaining item now has a ready-to-use brief, plan or recommendation in **[Doc 13](13-decision-briefs-and-closure-plan.md)**; nothing is left as a blank. Diagrams and OpenAPI are verified (all 8 Mermaid diagrams render with Mermaid 11.4.1; OpenAPI seed lints valid).

**Items that only people outside this documentation can close (briefs ready in Doc 13):**
1. Legal review — counsel brief with 9 questions (Doc 13 §1); needs an assigned owner and budget.
2. Independent threat-model review and sandbox escape test — engagement briefs (Doc 13 §3); sandbox evaluation matrix (Doc 13 §2).
3. Owner sign-off on recommendations: gateway build (§4), cloud/region procedure (§5), pricing structure (§6), team plan (§7).
4. Calibration of provisional numbers — method, data and timing per number (Doc 13 §8); requires running the fixtures in Phase 0–1.
5. Residual unverified facts after round-2 verification (`01-research-parts/01f-verification-vendors.md`): only (a) the exact OWASP Top 10:2025 release date (OWASP publishes none — cite without a date), (b) the k6 AGPL "-only/-or-later" variant (no official source states it), (c) Gemini API SOC 2/ISO scope (not claimed anywhere). None blocks design; (b) goes to counsel with Doc 13 §1 Q1.

## 1. Reading order and status

| # | Document | Purpose | Status |
|---|---|---|---|
| 00 | This file | Index, traceability, decisions, glossary | Draft |
| 01 | [Competitor research & vision](01-competitor-research-and-vision.md) | Research synthesis + 4 sourced appendices (`01-research-parts/`) | Draft; some items unverified (see §4) |
| 02 | [SRS](02-software-requirements-specification.md) | Requirements, modes, tiers, decisions | Draft |
| 03 | [Module specs](03-audit-module-specifications.md) | 21 modules, severity/confidence rules | Draft |
| 04 | [Architecture](04-system-architecture-and-infrastructure.md) | Components, zones, storage, tech choices | Draft; sandbox tech undecided |
| 05 | [Security & threat model](05-security-architecture-and-threat-model.md) | 20 threats, controls | Draft; needs independent review |
| 06 | [Database](06-database-schema-and-er-diagram.md) | Schema, ER, RLS | Draft |
| 07 | [API & OpenAPI](07-api-architecture-and-openapi.md) | Conventions, endpoints, seed spec | Draft; YAML linted valid (0 errors, 18 style warnings) |
| 08 | [AI orchestration](08-ai-orchestration-and-remediation-architecture.md) | Gateway, injection defence, remediation | Draft |
| 09 | [UI/UX](09-ui-ux-and-dashboard-specification.md) | Screens, scores, components | Draft |
| 10 | [Testing/QA](10-testing-and-qa-plan.md) | Fixtures, accuracy, suites, gates | Draft |
| 11 | [Deployment/DevOps](11-deployment-and-devops-plan.md) | Environments, CI/CD, SRE, readiness | Draft |
| 12 | [Roadmap](12-development-roadmap-and-milestones.md) | Phases, gates, acceptance | Draft |
| 13 | [Decision briefs & closure plan](13-decision-briefs-and-closure-plan.md) | Briefs/recommendations for every open item | v1.0 |

## 2. Traceability: original brief → where it is addressed

| Brief part | Topic | Addressed in |
|---|---|---|
| 1 Overview | Vision, objective, 15-step user journey | 01 §1, 02 §1, 02 §5, 09 §4.3 |
| 2 Research-first | Products, standards, methodology, deliverables | 01 (+appendices A–D), verification addenda 01e/01f |
| 3.1 GitHub | App, branch/commit, read-only, revoke, incremental | 02 FR-ING-1/2, 04 §6, 05 T10, 07 §2, 10 §5.6 |
| 3.2 ZIP | Limits, bomb/traversal/malware, isolation, retention | 02 FR-ING-3..5, 05 T01–T03, 10 §5.2, 06 `project_versions` |
| 3.3 Detection | Stack/inventory, unknown/mixed stacks | 02 §5.3, 10 fixtures `mixed-unknown` |
| 4 Modules 01–21 | Purpose/scope/checks/engines/findings/severity/fix/verification/limits | 03 (all 21), 02 §6 tiers |
| 5 Findings engine | Fields, severity, confidence, classifications, passed vs not performed | 02 §5.5/§7, 03 §0, 06 §3.4, 09 §1/§3 |
| 6 AI engine | Roles, provider abstraction, workflow, no unverified fix claims | 08 §1–§3, §7 |
| 7 Remediation | L1/L2/L3, branch/PR, rollback | 08 §7, 07 §2, 06 §3.5 |
| 8 Dashboard/UX | Navigation, scores, findings UI | 09 |
| 9 Reports | Formats, sections, commit/version/timestamp | 02 §5.7, 09 §4.9, 10 §5.9 |
| 10 Technical architecture | Stack with justification | 04 §2 |
| 11 Platform security | Tenant isolation, sandbox, secrets, retention, IR | 05, 04 §4, 11 §9 |
| 12 System workflow/diagrams | Lifecycle, boundaries | 04 §3–§5 |
| 13 Database | Entities, columns, keys, RLS, ER | 06 |
| 14 API | Endpoints, OpenAPI, pagination, errors, limits | 07 |
| 15 Scalability/cost | Large repos, monorepo, autoscaling, AI cost | 04 §8, 08 §4–§6, 11 §10 |
| 16 Testing/acceptance | Fixtures, DoD | 10, 02 §9 |
| 17 Roadmap | Phases | 12 (with Phase 0 added, reordering explained) |
| 18 Assistant rules | Research, gaps, tradeoffs, no overclaiming | 01 §5, 02 §2, throughout |
| 19 Deliverables 01–12 | Ordered documents | This package (numbering matches) |

Brief items deliberately changed or deferred: optional graph DB dropped (04 §2); Roles/Permissions/AuditModules tables omitted (06 §1); load testing and live checks placed in opt-in live-target tier (02 §4); business logic, backup/DR, privacy, readiness kept advisory (03, 02 §6).

## 3. Decision log

| Date | Decision | Source |
|---|---|---|
| 2026-11-30 | Delivery staged: Docs 01–02, then 03–05, 06–08, 09–12 | Owner |
| 2026-11-30 | First customer: enterprise/regulated | Owner |
| 2026-11-30 | Mode B after independent sandbox pen-test (Phase 4) | Owner |
| 2026-11-30 | Hosted first; BYOK/self-hosted later (Phase 7) | Owner |
| 2026-11-30 | MVP languages: JS/TS + Python | Owner |
| 2026-11-30 | Resolve enterprise tension via design-partner beta (option a) | Owner |
| 2026-11-30 | Launch LLM tiers: `zdr_only`, `standard`; beta uses `zdr_only` | Owner |
| 2026-11-30 | Severity computed from CVSS v4/EPSS/KEV/reachability; AI never sets severity | Recommendation (02 FR-FND-2) |
| 2026-11-30 | PostgreSQL + RLS, no graph DB; modular monolith + isolated worker fleet | Recommendation (04) |

## 4. Open items register (consolidated)

| # | Item | Owner needed | Where |
|---|---|---|---|
| O1 | Legal review: licenses (AGPL/GPL/LGPL, Semgrep rules, CodeQL), DPAs, vendor terms, incident duties, CRA applicability | **Unassigned** | 01 §3, §7 |
| O2 | Sandbox technology choice + independent escape test | Engineering + external tester | 04 §11, 05 §7 |
| O3 | Independent review of threat model | External security engineer | 05 §7 |
| O4 | Build vs adopt LLM gateway | Engineering | 08 §11 |
| O5 | Cloud vendor/region, data residency | Owner | 11 §12 |
| O6 | Score weights and precision thresholds calibration | Engineering | 09 §9, 10 §9 |
| O7 | ~~OpenAPI seed lint + diagram rendering check~~ **Closed 2026-11-30** | — | 07, Doc 13 |
| O8 | Unverified research items (see verification addenda 01e/01f) | Research | 01 §7 |
| O9 | Pricing/packaging model | Owner | 12 §9 |
| O10 | Team size to convert estimates to dates | Owner | 12 §9 |

## 5. Glossary

| Term | Meaning in this project |
|---|---|
| Audit | One run of selected modules against one project version |
| Check | The smallest assessed item inside a module; ends in exactly one outcome |
| Outcome | `passed`, `failed`, `not_assessed`, `not_applicable`, `error` |
| Not assessed | Check was planned but not performed (reason code recorded); never counts as passed |
| Finding | A logical issue in a project, identified by a stable fingerprint |
| Observation | A finding as seen in a specific audit |
| Classification | `confirmed`, `likely`, `potential`, `false_positive_candidate` |
| Severity basis | Inputs (CVSS, EPSS, KEV, reachability, adjustments) that produced the severity |
| Mode A / B / C | Static / build-and-test in sandbox / live target |
| Tier T1–T5 | Delivery grouping of modules by how well they can be evidenced |
| Zone Z0–Z5 | Trust zones: internet, control plane, ingestion sandbox, scan workers, build/test sandbox, live-target runners |
| Control plane | API, orchestrator, DB; never executes customer code |
| Worker / sandbox | Ephemeral isolated compute running scanners or tests |
| RLS | PostgreSQL Row-Level Security enforcing tenant isolation |
| Tenant policy | Per-org settings: LLM data policy, budgets, Mode B/live/remediation toggles |
| ZDR | Zero data retention at an LLM provider (feature/model eligibility varies) |
| BYOK | Bring your own key (customer's LLM provider account) |
| LLM gateway | Internal layer applying policy, redaction, budgets, routing, validation to every LLM call |
| Verified resolved | Status granted only by the verification service: fingerprint gone on re-scan and tests pass (where present) and no new findings |
| Design-partner beta | Pilot with a few enterprise organisations before general availability |
| SARIF | Static Analysis Results Interchange Format (2.1.0) |
| SBOM | Software bill of materials (CycloneDX/SPDX) |
| CVSS / EPSS / KEV | Severity scoring / exploit-probability scoring / CISA Known Exploited Vulnerabilities list |
| CWE | Common Weakness Enumeration |
| SSDF / SLSA | NIST Secure Software Development Framework / supply-chain integrity levels |
