# Document 02 — Software Requirements Specification (SRS)

Status: DRAFT for review · Date: 2026-11-30 · Inputs: Doc 01 (research & decisions)
Requirement keywords: **MUST / SHOULD / MAY** (RFC 2119). Priority: P0 = MVP, P1 = v1, P2 = later.
Items marked ⚠ depend on an open decision in Doc 01 §7.

## 1. Purpose and scope

An evidence-based audit platform for existing software projects. It ingests a repo or ZIP, runs isolated deterministic scanners, uses LLMs for explanation/triage/fix drafting, and verifies fixes before reporting them resolved.

**Non-goals (explicit).** No guarantee of complete security or production readiness; no legal-compliance certification; no automatic changes to a customer's main branch or production; no execution of customer code on the control plane; no building of a general monitoring product.

## 2. Principles (design constraints)

1. **Evidence or it isn't a finding.** Every finding carries code location/evidence or a reproducible test result.
2. **Deterministic first, AI second.** LLMs triage, explain and draft; they never originate severity or declare fixes.
3. **Honest coverage.** Each check ends as `passed | failed | not_assessed | not_applicable | error`. "Not assessed" never scores as pass.
4. **Untrusted input.** Repo contents are hostile data, for scanners and for LLM prompts.
5. **Least privilege, tenant isolation everywhere** (DB, storage, queues, workers, caches, LLM context).
6. **Reproducible.** Scanner versions, rule versions and commit/archive hash recorded per run.

## 3. Actors

Developer/Owner · Org Admin · Org Member (viewer/editor) · Auditor (read-only, external) · Platform Admin (internal) · System (workers, scheduler) · Integrations (GitHub, LLM providers, Sentry etc.).

## 4. Analysis modes (key architectural distinction)

| Mode | Needs | Modules | Risk controls |
|---|---|---|---|
| **A. Static (repo-only)** | Source only | Most of 01–06, 09–13, 15–16 (source), 18–21 (partial) | Sandboxed workers, no network |
| **B. Build/Test** | Executes project build/tests | Coverage, test results, fix verification | Container, no egress, CPU/mem/time caps ⚠ highest risk tier |
| **C. Live target** | Customer-owned running URL/env | Lighthouse, ZAP, k6, Playwright, header checks | Ownership verification, rate/volume caps, explicit authorization, kill switch |

Production targets MUST NOT receive load or active scanning without explicit authorization and enforced limits.

## 5. Functional requirements

### 5.1 Accounts, orgs, access (P0)
- FR-ACC-1 Email+password with MFA (TOTP/WebAuthn) and SSO via OIDC (P1). Passwords hashed with Argon2id.
- FR-ACC-2 Organizations, members, roles (Owner, Admin, Member, Viewer, Auditor); permission checks server-side on every request.
- FR-ACC-3 Audit log of security-relevant actions, immutable and exportable.
- FR-ACC-4 Account/org data export and deletion.

### 5.2 Source ingestion (ZIP: P0 · GitHub: P1, delivered in roadmap Phase 2 per Doc 12)
- FR-ING-1 (P1) GitHub App integration (preferred over OAuth: fine-grained, per-repo, read-only by default); repo list, branch/commit selection, revoke access, incremental rescan.
- FR-ING-2 Every audit records exact commit SHA (GitHub) or SHA-256 + size of ZIP.
- FR-ING-3 ZIP upload with limits (size, file count, depth, expansion ratio), integrity check, path-traversal and symlink rejection, zip-bomb guard, nested archive limits, malware scan, quarantine on failure.
- FR-ING-4 Extraction only inside an isolated ingestion worker; never on the API tier.
- FR-ING-5 Configurable retention; user-initiated deletion with deletion confirmation record.
- FR-ING-6 Monorepo support: workspace detection and per-package scoping (P1).

### 5.3 Project detection (P0)
- FR-DET-1 Detect languages, frameworks, package managers, DBs, auth, payments, cloud/deploy, Docker/CI, test and monitoring tools from manifests/config files.
- FR-DET-2 Output a **confidence-scored inventory**; unknown stacks degrade gracefully (generic scanners still run; unsupported modules marked `not_applicable`/`not_assessed` with reason).

### 5.4 Audit orchestration (P0)
- FR-ORC-1 Audit = set of module runs → scanner runs, executed as queued jobs with retry (idempotent), cancel, timeout, progress.
- FR-ORC-2 User selects modules/profile (Quick, Standard, Deep); the plan shows which checks will and will not run, before start.
- FR-ORC-3 Incremental scans: only changed files/modules re-analyzed where scanners support it; full scan on config change.
- FR-ORC-4 Fair-share and priority queues; per-tenant concurrency limits.
- FR-ORC-5 Scanner and rule versions pinned and recorded; upgrades are controlled releases.

### 5.5 Findings engine (P0)
- FR-FND-1 Normalized finding record (see §7) produced from scanner output (SARIF in/out supported).
- FR-FND-2 **Severity is computed**, not asserted: CVSS v4.0 base where applicable, adjusted by EPSS, CISA KEV, reachability evidence and confidence. Method documented and shown in the UI. AI output MAY alter *confidence* and *triage state suggestion* only.
- FR-FND-3 Classification: `confirmed | likely | potential | false_positive_candidate`; plus check outcomes `not_assessed | not_applicable`.
- FR-FND-4 Deduplication/correlation across scanners with fingerprinting stable across commits.
- FR-FND-5 Lifecycle: `open → acknowledged → fix_proposed → fix_applied → verified_resolved | accepted_risk | false_positive` with justification, actor and timestamp; reopen on regression.
- FR-FND-6 Secret findings display masked evidence only (never full values); stored encrypted; rotation guidance.
- FR-FND-7 Baselines and suppressions with expiry.
- FR-FND-8 Standards tags on findings (CWE, OWASP Top 10 / ASVS / API Top 10 / LLM Top 10, WCAG criterion) from the taxonomy in Doc 01 Appx D.

### 5.6 AI analysis and remediation (P1; deterministic parts P0)
- FR-AI-1 Provider-abstraction layer (Claude/OpenAI/Gemini/local); structured JSON-schema outputs with a normalized schema subset; model routing by task; fallback and retry.
- FR-AI-2 **Per-tenant data policy** (`zdr_only | byok | self_hosted | standard`) gates models and features; consumer/free tiers never used on customer code.
- FR-AI-3 Context builder sends only relevant slices (finding location, enclosing function, callers, dependency metadata), with secret redaction before any LLM call; token/cost budgets per audit and per tenant; response caching keyed by content hash.
- FR-AI-4 Prompt-injection defence: repo text delimited as data, tool-less analysis calls for triage, no agent tool access to network/secrets, output schema validation, injection-attempt detection logged as a finding candidate.
- FR-AI-5 Remediation levels: L1 Explain; L2 Generate patch + tests + diff; L3 Apply (branch + PR) only after explicit approval.
- FR-AI-6 L3 flow: new branch → apply patch → run build/tests (Mode B) → rescan affected modules → open PR with evidence. Never write to default/protected branches; support rollback and patch history.
- FR-AI-7 A finding becomes `verified_resolved` only if the same scanner no longer reports its fingerprint **and** (where tests exist) tests pass; otherwise status stays `fix_applied`. The UI shows the evidence.
- FR-AI-8 Every AI explanation is labelled AI-generated and links to underlying evidence.

### 5.7 Reporting (P0 basic, P1 full)
- FR-RPT-1 HTML, JSON, CSV (P0); PDF (P1).
- FR-RPT-2 Report always includes: commit/ZIP hash, timestamp, scanner/rule versions, modules completed, **modules not assessed with reasons**, limitations.
- FR-RPT-3 Executive summary with transparent score formula; score is capped/flagged when required checks were not assessed (no perfect score on partial coverage).
- FR-RPT-4 Diff between two audits (new/resolved/regressed).

### 5.8 UI (P0 core)
Navigation as per brief (Overview, Projects, New Audit, Security, Performance, Architecture, Findings, AI Fix Center, Reports, History, Integrations, Settings). Requirements:
- Every number on every screen is backed by stored results; no seeded/fabricated data in production builds.
- Coverage view distinguishes passed / failed / not assessed / not applicable / errored.
- Findings: filter, search, code evidence viewer, standards tags, false-positive with justification, compare with previous audit.
- Architecture Explorer renders Mermaid from stored, evidence-linked edges; inferred edges visibly labelled.
- Accessible (WCAG 2.2 AA target) and responsive.

### 5.9 Notifications, usage, billing (P1/P2)
Email/webhook notifications; usage metering (scans, LOC, LLM tokens); plan limits; billing provider integration (P2).

### 5.10 Integrations (P1)
GitHub Action / CI mode with SARIF upload; PR comments; Sentry/OpenTelemetry import for prioritization; export to Grafana/Prometheus (P2); webhooks.

## 6. Module catalogue and delivery tiers

Original 21 modules, regrouped by what can honestly be evidenced. Each module spec (purpose, checks, engines, finding format, severity, verification, limitations) is in Doc 03.

| Tier | Modules | Engines (from Doc 01) | Notes |
|---|---|---|---|
| **T1 Static core (P0; modules 06, 05, 01, 13 in roadmap Phase 1, modules 09, 10 in Phase 2 — Doc 12)** | 06 Secrets; 05 Dependencies (+SBOM); 01 AppSec (static); 13 Infra/Docker/IaC; 09 Code quality; 10 Architecture (static graph) | Gitleaks/successor, Trivy, Dependency-Check, Semgrep engine + **own rules**, Checkov, Hadolint (process), ESLint/Knip/dep-cruiser/Madge | Highest evidence quality |
| **T2 Static + inference (P1)** | 02 AuthN/Z; 03 API discovery; 04 DB; 11 Errors/logging; 12 Testing audit; 19 Reliability; 20 AI/LLM security; 15/16 source-level a11y/SEO | Semgrep rules, framework parsers, OpenAPI diff, AI-assisted cross-file analysis (labelled) | Findings often `likely/potential` |
| **T3 Build/Test (P1)** | Coverage, failing/flaky tests, fix verification | Project's own test runner in sandbox | High-risk execution tier |
| **T4 Live target (P2)** | 07 Perf (runtime), 08 Load (opt-in), 15/16 live, dynamic AppSec | Lighthouse, ZAP, k6 (process), Playwright | Ownership proof + caps |
| **T5 Advisory/checklist (P2)** | 14 Business logic; 17 Backup/DR; 18 Privacy; 21 Production readiness | Questionnaire + code evidence + AI hypotheses | **Never** asserts pass without evidence (e.g., backups need restore-test evidence; privacy ≠ legal compliance) |

**Added modules/capabilities** (from research): SBOM & supply-chain (SLSA/OpenSSF Scorecard signals), license compliance, CI/CD pipeline security (Actions permissions, pinned actions), LLM cost/abuse controls, secrets-in-history, reproducible scan config, baseline management.

**Module 21 (Production readiness)** is a derived, rule-based gate: list of mandatory blockers computed from other modules' outcomes; "not ready" if any mandatory check is failed *or not assessed*.

## 7. Data requirements — findings record

`finding_id, audit_id, module, rule_id, title, description, severity, severity_basis{cvss, epss, kev, reachability, adjustments}, confidence, classification, status, file, line_start/end, evidence{snippet_masked, trace}, root_cause, impact, exploitability, recommended_fix, suggested_patch_ref, verification_method, fingerprint, standards_tags[], scanner{name,version,rule_version}, first_detected, last_detected, ai_annotations{model, prompt_hash, labelled:true}`.

## 8. Non-functional requirements

| Area | Requirement |
|---|---|
| Security (platform) | See Doc 05. Isolated workers (no control-plane code execution), egress deny-by-default, encryption in transit/at rest, per-tenant keys for stored source (P1), secret redaction, rate limiting, CSRF, secure headers, SBOM and dependency scanning of our own code, incident-response plan |
| Isolation | Tenant ID enforced in DB (row-level security), object-storage prefixes + policies, queue payload scoping, worker ephemeral workspaces wiped after each job, LLM context never shared across tenants |
| Performance | Quick scan of ≤50k LOC repo: target ≤10 min p90 (to be validated); UI p95 API <500 ms (non-scan endpoints) |
| Scalability | Horizontal worker autoscaling on queue depth; large-repo chunking; monorepo scoping |
| Reliability | Jobs idempotent and resumable; at-least-once delivery with dedupe; graceful cancellation; RPO ≤ 5 min (PITR)/RTO ≤ 4h for platform DB (initial targets, aligned with Doc 11 §8) |
| Observability | Structured logs with correlation IDs, metrics, traces (OpenTelemetry), error tracking |
| Privacy | Retention config, deletion SLA, data-processing records, sub-processor list (LLM vendors) disclosed |
| Accessibility | WCAG 2.2 AA |
| Cost | Per-audit LLM budget; caching; batch for non-interactive; never send whole repo to an LLM |
| Maintainability | Scanner adapters behind one interface; module plugins; typed contracts (OpenAPI, JSON Schema) |

## 9. Acceptance criteria (summary; full in Doc 10)

A module is done only if: scope and supported stacks documented; engine integrated; results normalized; evidence present; severity logic documented; FP handling exists; automated tests pass on **real fixtures** (deliberately vulnerable and safe apps); limitations documented; UI wired to real backend results. Platform-level: ZIP-security suite, tenant-isolation tests, worker-failure/cancel/retry tests, report-accuracy tests, remediation-verification tests.

## 10. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Malicious archives/repos attack workers | Sandboxed ephemeral workers, seccomp/gVisor-class isolation ⚠ (to be chosen in Doc 04/05), no egress, limits |
| Prompt injection via source files | FR-AI-4 |
| Customer code leaks via LLM vendor | Data-policy tiers, redaction, ZDR/BYOK/self-hosted |
| License contamination (AGPL/GPL/Semgrep rules/CodeQL) | Process isolation, own rules, legal review ⚠ |
| False positives erode trust | Confidence model, triage, FP feedback, fixtures with measured precision/recall published |
| Live scanning abused to attack third parties | Ownership verification, caps, audit trail |
| Score gaming/overconfidence | Coverage-capped scores, "not assessed" first-class |
| LLM cost overrun | Budgets, caching, routing, batch |
| Scope creep (21 modules) | Tiered delivery; T1 first |

## 11. Architectural decisions recorded here (rationale in Doc 04)

1. GitHub **App** over OAuth app — per-repo, read-only default, revocable. *(Recommendation.)*
2. PostgreSQL only (no graph DB); architecture graph stored as edges with `evidence|inferred` flag; Mermaid rendered on demand.
3. Queue/worker split with containerized scanners; control plane never touches customer code.
4. Findings normalized to SARIF-compatible internal model.
5. Severity computed from standards-based inputs; AI limited to confidence/explanation.
6. Own Semgrep-compatible rule set to avoid Semgrep rules license restrictions ⚠.

## 12. Product-owner decisions and open questions

Decisions recorded 2026-11-30 (owner answers):

| # | Question | Decision |
|---|---|---|
| 1 | First target customer | **Enterprise / regulated** |
| 2 | Mode B timing | **After independent sandbox pen-test** (roadmap Phase 4, gate G4) |
| 3 | Hosting | **Hosted first; BYOK/self-hosted LLM later** (roadmap Phase 7) |
| 4 | MVP languages | **JS/TS + Python** |

✅ **RESOLVED 2026-11-30: option (a), enterprise design-partner beta.** Roadmap unchanged in order; first external release is a design-partner programme with a small number of enterprise/regulated organisations under a pilot agreement (DPA, ZDR-only LLM policy, read-only GitHub or ZIP, no Mode B until G4). No general-availability claim until Phase 7 acceptance. See Doc 12 §2a and Doc 11 §11. Original analysis retained below.

⚠ **Tension analysed:** an enterprise/regulated first customer typically requires SSO, enforced MFA, per-tenant keys, BYOK or self-hosted LLM, data-residency options, SOC 2 evidence and a security questionnaire process *before* purchase. Those are currently Phase 7 (Doc 12) while decision 3 defers BYOK/self-hosted. Options: (a) keep the roadmap and treat the first release as a design-partner/private-beta programme with enterprises (no GA claim until Phase 7); (b) pull SSO, enforced MFA, per-tenant keys, BYOK and SOC 2 readiness forward into Phases 1–3, lengthening time to first release; (c) revisit decision 1 to start with agencies/startups and move to enterprise at Phase 7. Recommendation: (a), because it keeps the proven-safety gates (G3/G4) intact while letting enterprises validate the product. Doc 12 and Doc 11 will be updated to match once chosen.

Still open:
5. ✅ DECIDED 2026-11-30: launch LLM data-policy tiers are `zdr_only` and `standard`; `byok`/`self_hosted` later (Phase 7). Design-partner beta uses `zdr_only` only (Doc 12 §2a); `standard` requires explicit tenant acceptance of vendor retention terms.
6. Budget and owner for legal review of licenses and vendor terms (Doc 01 §3, §7) before build.
7. ~~Enterprise-vs-roadmap tension~~ resolved: design-partner beta (a).

## 13. Traceability to original brief

Original Parts 3, 4, 5, 6, 7, 8, 9, 11 map to §5.2, §6, §5.5, §5.6, §5.6, §5.8, §5.7, §8 respectively; Parts 10, 12–15, 17 are specified in Docs 04–08, 12.
