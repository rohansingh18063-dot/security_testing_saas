# Document 03 — Detailed Audit Module Specifications

Status: DRAFT · Date: 2026-11-30 · Depends on: Doc 01 (tools, licenses), Doc 02 (modes/tiers)

Conventions: **Mode** A=static, B=build/test, C=live target (Doc 02 §4). **Tier** T1–T5 (Doc 02 §6). Engines marked ⚠L need license review (Doc 01 §3). "Own rules" = our authored Semgrep-compatible rule set. Every module emits findings per Doc 02 §7 and outcomes `passed|failed|not_assessed|not_applicable|error` per check. Standards tags per Doc 01 Appx D.

## 0. Shared specification

### 0.1 Severity (all modules)
`severity = f(base, exploit_context, reachability, confidence)` where base = CVSS v4.0 (vulns with CVE/CWE mapping) or the module's documented rubric (quality/ops findings); adjusted **up** for CISA KEV listing or high EPSS, **down** for unreachable code paths or test-only files. Rubric for non-CVSS findings: Critical = directly exploitable/data-loss without preconditions; High = exploitable with common preconditions; Medium = defense-in-depth failure; Low = hygiene; Info = observation. Rubrics are versioned and shown in the UI. AI never sets severity.

### 0.2 Confidence and classification
`confirmed` (deterministic proof or reproducible test), `likely` (scanner match + corroborating context), `potential` (pattern/AI hypothesis), `false_positive_candidate` (matched suppression heuristics/test fixtures/dead code). Module outcomes for checks not run: `not_assessed` (with reason: missing evidence / unsupported stack / mode not enabled) or `not_applicable`.

### 0.3 False-positive handling (all modules)
Path heuristics (tests, fixtures, vendored), reachability filter where available, cross-scanner corroboration, optional AI triage (advisory, schema-validated, labelled), user FP marking with justification (feeds per-project suppressions with expiry; aggregate signal tunes rules, never silently auto-suppresses).

### 0.4 Verification (all modules)
Fix verified only when (a) fingerprint absent from re-scan by the same engine and (b) project tests pass if present (Mode B). Otherwise status `fix_applied`.

---

## Module 01 — Application Security (static) · T1 · Mode A (dynamic part = Mode C, T4)
- **Purpose/scope:** Source-level vulnerability classes in application code and config.
- **Checks:** injection (SQL/NoSQL/command/LDAP), XSS, CSRF protections, SSRF, path traversal, open redirect, unsafe deserialization, weak crypto, insecure file upload, CORS/CSP/header configuration, insecure defaults, sensitive data exposure, rate limiting presence.
- **How/engines:** Semgrep engine + own rules (taint mode for JS/TS, Python first), ESLint security plugins, config parsers for framework settings; dynamic: ZAP baseline (Mode C only).
- **Data:** source tree, framework config, detected stack.
- **Severity:** CWE-mapped CVSS v4 estimate + reachability from entry points; confidence from taint-path completeness.
- **Fix:** framework-specific patch templates, then AI-drafted multi-file patch.
- **Limits:** static analysis misses runtime/business context; no claim of complete vulnerability detection; taint through dynamic dispatch/reflection yields `potential`.

## Module 02 — Authentication & Authorization · T2 · Mode A
- **Checks:** registration/login/logout/reset/email-verify flows; password hashing; JWT (alg, exp, audience, secret strength, storage); session fixation/invalidation; refresh rotation; MFA presence; RBAC/permission middleware coverage; admin routes; tenant-isolation checks in queries; missing authz on routes.
- **How:** route/handler extraction per framework (Express, NestJS, Next.js, FastAPI, Django first) → graph of route→middleware→data access; rules flag routes lacking authn/authz and queries lacking tenant predicate; AI used to interpret custom policy code (labelled, `likely/potential`).
- **Severity:** missing authz on state-changing/data route = High+ ; confidence limited by static inference.
- **Limits:** cannot prove authorization is correct; custom/decorator-based auth may be missed → coverage reported as "N of M routes analyzed".

## Module 03 — API Security & Discovery · T2 · Mode A (+C)
- **Checks:** endpoint inventory (REST/GraphQL/webhooks), auth per endpoint, input validation, response shaping/excessive data exposure, BOLA indicators, versioning, rate limiting, error handling; OpenAPI vs implementation drift.
- **How:** framework route parsers, GraphQL schema parsing, OpenAPI parse/diff; endpoint relationship diagram (Mermaid) with evidence/inferred edges.
- **Standards:** OWASP API Top 10 2023.
- **Limits:** dynamically registered routes missed; live API fuzzing is T4.

## Module 04 — Database · T2 · Mode A (runtime = authorized test DB only)
- **Checks:** schema/migration review (PostgreSQL, MySQL, MongoDB first), missing indexes for query patterns, N+1 patterns in ORM code, pooling config, transaction usage, injection exposure, sensitive columns unencrypted/plaintext, tenant column coverage, backup config references.
- **How:** migration/ORM-model parsing (Prisma, TypeORM, Sequelize, SQLAlchemy, Django ORM, Mongoose), query-pattern rules, ER diagram from schema.
- **Constraint:** no production credentials ever requested; runtime EXPLAIN only on explicitly authorized test DB (P2).
- **Limits:** index recommendations are `potential` without runtime stats.

## Module 05 — Dependencies & Supply Chain · T1 · Mode A
- **Checks:** inventory + SBOM (CycloneDX 1.7 / SPDX), known CVEs incl. transitive, deprecated/unmaintained, license policy, lockfile consistency, typosquat/suspicious package heuristics, OpenSSF Scorecard signals, unpinned CI actions.
- **Engines:** Trivy, OWASP Dependency-Check (cross-check), OSV data, license scanner.
- **Severity:** CVSS from advisory + EPSS + KEV + **reachability** (import/call-graph where supported; else flagged "reachability unknown").
- **Fix:** upgrade plan with compatibility check (build+tests in Mode B) — never auto-upgrade blindly.
- **Limits:** vuln DB freshness timestamp shown on every result; reachability partial.

## Module 06 — Secrets & Credentials · T1 · Mode A
- **Checks:** keys/tokens/passwords/private keys in working tree, **git history**, env files, CI config; entropy + provider-specific patterns.
- **Engines:** Gitleaks now, planned migration to its named successor Betterleaks (both MIT; Gitleaks is maintenance-mode), custom provider patterns, verification-by-format only (we do **not** test keys against vendors by default; optional user-initiated validity checks P2).
- **Evidence:** masked (first/last 2 chars + type + location); full value never stored in plaintext or sent to LLM.
- **Fix:** rotate/revoke guidance per provider, history-rewrite advice, `.gitignore`/secret-manager patch.
- **Severity:** Critical if live-format cloud/prod credential in default branch history; reduce for test/example values.

## Module 07 — Performance & Loading · T2 source / T4 runtime
- **Static (A):** bundle-size estimates from build config/dependency weight, unoptimized images, missing lazy-loading/code-splitting, sync blocking calls in handlers, missing caching headers config.
- **Runtime (C):** Lighthouse (lab metrics: LCP, INP proxy/TBT, CLS), PSI/CrUX for public sites (field data).
- **Rule:** reports separate **estimate (source)** from **measurement (runtime)**; never mix in one score without labels.
- **Limits:** Lighthouse is lab data; backend CPU/memory leaks require profiling a running instance (T4).

## Module 08 — Load & Scalability · T4 · Mode C (opt-in)
- **Capabilities:** generated k6 scripts from discovered endpoints; profiles: smoke, load, stress, spike, soak; p50/p95/p99, error rate, throughput.
- **Safeguards (MUST):** domain-ownership verification (DNS TXT or file token), explicit authorization checkbox + signed scope, hard caps on VUs/rate/duration, default deny for production hosts unless flagged and capped, kill switch, audit log. k6 is AGPL ⚠L → separate process.
- **Limits:** results reflect the target's environment, not production capacity; bottleneck attribution needs target-side telemetry.

## Module 09 — Code Quality & Maintainability · T1 · Mode A
- **Checks:** duplication, dead code/unused exports/deps (Knip), complexity, file/function size, circular deps (Madge/dependency-cruiser), lint config, naming/consistency.
- **Engines:** ESLint, Knip, dependency-cruiser, Madge (JS/TS); language-native linters for Python (ruff/radon) as next.
- **Severity:** Low/Info mostly; Medium for cycles in core modules. Debt score is a documented formula, not a finding.

## Module 10 — Architecture & System Design · T1 · Mode A
- **Outputs:** system, folder, module-dependency, API-flow, DB-relationship, auth-flow, third-party-integration diagrams (Mermaid).
- **Rule:** each edge stores `{source:evidence|inferred, file:line}`; inferred edges rendered dashed/labelled; no edge without a basis.
- **Findings:** layering violations, god modules, SPOFs visible in code/config.

## Module 11 — Error Handling & Logging · T2 · Mode A
- **Checks:** unhandled promise/exception patterns, missing error middleware/React error boundaries, stack-trace exposure, sensitive data in logs, unstructured logging, correlation IDs, retry/backoff misuse, monitoring/alerting SDK presence (Sentry/OTel).
- **Limits:** presence of SDK ≠ alerting configured → `potential`/`not_assessed` for alerting.

## Module 12 — Testing & QA · T2 static / T3 execute
- **Static:** detect frameworks, test file ratio, critical-path coverage heuristic (auth/payment routes lacking tests), CI runs tests.
- **Execute (Mode B):** run tests in sandbox → pass/fail, coverage report import (lcov/cobertura), flaky detection via repeated runs (opt-in).
- **Rule:** coverage % never presented as correctness.

## Module 13 — Infrastructure & DevOps · T1 · Mode A
- **Checks:** Dockerfile (root user, latest tags, secrets in layers), Compose, Kubernetes manifests (privileged, hostPath, no limits, PSS), CI/CD (excess permissions, unpinned actions, secrets exposure), Terraform/CloudFormation, env var handling, rollback/deploy scripts.
- **Engines:** Checkov, Hadolint ⚠L, Trivy config scan, own CI rules.
- **Standards:** Docker/Kubernetes official guidance, CIS (version ⚠ to confirm).

## Module 14 — Business Logic · T5 · Mode A + AI hypotheses
- **Scope:** payments, subscriptions, refunds, credits, discounts, webhooks idempotency, ownership checks.
- **How:** deterministic pattern checks where possible (webhook handlers lacking signature verification/idempotency key; price computed client-side; missing ownership predicate); AI-assisted flow reading produces **hypotheses** with cited code, classification ≤ `likely`.
- **Rule:** AI findings without code evidence or reproducible test are discarded.
- **Limits:** cannot know intended business rules without user-provided spec → optional "business rules" input improves accuracy.

## Module 15 — Frontend Quality & Accessibility · T2 source / T4 live
- **Source:** JSX/HTML a11y lint (labels, alt, roles, contrast tokens where static), responsive meta, error/empty/loading states heuristics.
- **Live:** axe-core/Lighthouse a11y via Playwright; keyboard/screen-reader checks only partially automatable → reported as "automated subset (~partial coverage); manual testing required".
- **Standards:** WCAG 2.2 AA. Never claims WCAG conformance from automation.

## Module 16 — SEO & Web Quality · T2 source / T4 live
- **Source:** titles/meta/headings/canonical/robots/sitemap/OG/structured data in templates. **Live:** crawl for broken links, indexability, rendered output. Clearly separated.

## Module 17 — Backup, Recovery & Continuity · T5
- **Evidence-based checklist:** backup config in IaC/compose/scripts, retention, encryption, documented RTO/RPO, restore-test evidence (user-supplied artifact/log).
- **Rule:** no restore-test evidence ⇒ status `not_assessed`/`failed` for "backups verified"; never "pass".

## Module 18 — Privacy & Data Protection · T5
- **Checks:** PII fields in schemas/logs/analytics SDKs, third-party data sharing detected, retention/deletion/export endpoints present, consent mechanism present, privacy-policy consistency (user supplies URL/text).
- **Rule:** output is "evidence for review", not legal compliance; jurisdiction mapping requires user input (⚠ legal review for wording).

## Module 19 — Reliability & Availability · T2 · Mode A
- **Checks:** health endpoints, timeouts, retries with backoff, circuit breakers, graceful shutdown handlers, queue acks/DLQ, SPOF in manifests, single-replica deployments.

## Module 20 — AI/LLM Security · T2 · Mode A
- **Applies when:** LLM SDK/API usage detected.
- **Checks (OWASP GenAI LLM Top 10 — a 2026 edition exists and succeeds the 2025 one per Doc 01 verification addendum 01e; its item list could not be read, so re-map categories from the official page before implementing; agentic guidance: "OWASP Top 10 for Agentic Applications for 2026"):** prompt injection exposure (untrusted input into prompts/tools), LLM output used in exec/eval/SQL/HTML, over-privileged agent tools, RAG/vector store tenant isolation, API key exposure, missing token/cost limits, sensitive data in prompts/logs.
- **Engines:** own rules + AI-assisted flow tracing (labelled).

## Module 21 — Production Readiness · T5 (derived)
- **Mechanism:** rule engine over other modules' check outcomes against a versioned "readiness policy" (mandatory blockers vs recommended).
- **Verdicts:** `not_ready` (≥1 mandatory failed **or not assessed**), `conditionally_ready`, `ready_based_on_assessed_scope`. Never "production ready" unqualified; always lists unassessed scope.

---

## Appendix: Check outcome matrix per module (initial)

| Module | Typical `not_applicable` triggers | Typical `not_assessed` triggers |
|---|---|---|
| 02/03 | No server code | Unsupported framework for route extraction |
| 04 | No DB detected | Runtime stats unavailable |
| 07 runtime/08/15 live/16 live | — | No live target authorized |
| 12 execute | No tests | Mode B disabled |
| 17/18/14 | — | No user evidence supplied |
| 20 | No LLM usage | — |
