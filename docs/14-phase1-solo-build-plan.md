# Document 14 — Phase 1 Build Plan (solo developer + Claude)

Status: DRAFT · Date: 2026-11-30 · Depends on: Doc 02, 03, 04, 06, 09, 10, 12, 13
This is a planning estimate, not a commitment. Doc 12 sizes Phase 1 at 10–12 weeks for 5–6 people. For one person with Claude doing most of the typing, plan on **about 26 weeks of work plus a 2-week buffer (≈ 6.5 months)**. If work starts the week of 2026-12-07, the private alpha (gate G2) lands around **late June 2027**. Re-baseline after Sprint 0.

## 1. Goal

A user signs up, uploads a ZIP of a JS/TS or Python project, picks what to check, sees a plan of what will and will NOT run, and gets findings, a coverage view and a report, all from real stored results. Nothing is demo data.

This is the "first vertical slice" of Doc 12 Phase 1. It is a real product on its own and the base for every later phase.

## 2. Scope for one person

| Doc 12 Phase 1 item | Solo decision | Why |
|---|---|---|
| Auth (Argon2id, sessions) | **Keep** | Needed for everything |
| MFA (TOTP) | **Keep, late** (Sprint 12 if time allows; otherwise first week of Phase 2) | Small, but not on the critical path |
| Orgs + RBAC | **Simplify:** one org per user, roles owner/member only | Custom roles are not needed to validate the product |
| RLS tenant isolation + CI test matrix | **Keep, from day one** | Cannot be retrofitted (Doc 12 §1); cheap while the schema is small |
| ZIP upload + ingestion hardening | **Keep** | Untrusted input is the biggest risk |
| Detection JS/TS + Python | **Keep** | |
| Orchestrator (queue, retry, cancel, timeout, progress) | **Keep** | |
| Module 06 Secrets, 05 Dependencies + SBOM | **Keep** | Highest value, mature tools |
| Module 01 AppSec static | **Simplify:** Semgrep engine + about 15–20 own JS/TS rules | Own rules are what the accuracy gates measure |
| Module 13 Infra/Docker/IaC | **Keep last; first to cut if behind** | Lowest value per week |
| Findings engine, coverage model, scores | **Keep** (core of the product) | |
| UI | **Keep:** build the screens from the mockups, one slice per sprint | |
| Reports HTML + JSON | **Keep** | |
| Reports CSV | Keep if time allows | |
| Audit logging, retention, "delete source now" | **Keep** | |
| GitHub, AI, Mode B, live scans, PDF, billing, SSO | **Not in Phase 1** | Later phases |

Never cut: tenant isolation, ingestion hardening, the coverage model (five outcome states), and the tests that prove them.

## 3. Stack (from Doc 04, unchanged unless noted)

- **Web:** Next.js + TypeScript + Tailwind, TanStack Query, typed client generated from the OpenAPI in Doc 07.
- **API:** NestJS modular monolith. **DB:** PostgreSQL 16 with row-level security. **Queue:** BullMQ on Redis. **Files:** S3-compatible storage (MinIO locally).
- **Scanners:** one container image per engine, pinned by digest, read-only, non-root, no network, CPU/memory/time limits.
- **Isolation in Phase 1:** hardened containers are enough here, because Phase 1 never builds or runs customer code. Doc 04 rules out plain containers only for Mode B (running customer tests), which is Phase 4. The ZIP is treated as data only: scanners read it and never execute it.
- **Hosting for alpha:** one small cloud VM with docker-compose, plus managed Postgres backups. Pick a final cloud and region before the beta (Doc 13 §5).
- **Local dev:** docker-compose (Postgres, Redis, MinIO), fixtures only, no real customer data.

## 4. Sprint plan (2 weeks each)

Rule for every sprint: it ends with something you can click in the UI and a test suite that passes in CI. Do not leave the UI until the end.

| Sprint | Weeks | Build | Done when |
|---|---|---|---|
| 0 | 1–2 | Monorepo, docker-compose, CI. **Fixture corpus v0:** 3 vulnerable + 3 safe sample apps with a ground-truth list of real issues. Spike: run Trivy, Gitleaks, Semgrep on the fixtures and look at the raw output. Record decisions (Doc 13 §10 template). | Fixtures + ground truth committed; each scanner runs from a container on the fixtures; stack decisions recorded |
| 1 | 3–4 | DB schema subset from Doc 06, RLS policies, **tenant-isolation test matrix in CI**, signup/login (Argon2id), sessions, base layout from the mockups | Two test orgs provably cannot read each other's rows; login works end to end |
| 2 | 5–6 | Projects + **ZIP ingestion:** upload, size/file-count limits, zip-bomb, path-traversal and symlink rejection, safe extraction in a no-network container, antivirus scan, content hash, specific rejection reasons | Hostile-archive test corpus passes; Projects list + upload screens work |
| 3 | 7–8 | Stack detector (JS/TS, Python), audit state machine, queue, retry for infra errors only, cancel, timeouts, SSE progress, **plan preview** ("will run / will NOT run, and why") | New-audit wizard (5 steps) and progress screen run against real jobs |
| 4 | 9–10 | Scanner adapter framework + normalised finding format; **Secrets (06)** via Gitleaks; masked evidence, "in git history" flag | Secrets found on fixtures; no secret value ever stored or shown unmasked; Security → Secrets page live |
| 5 | 11–12 | **Dependencies + SBOM (05):** Trivy/OSV, CycloneDX SBOM download, upgrade plan, licence summary, vuln-DB freshness timestamp | Dependencies page live with real data |
| 6 | 13–14 | **Findings engine:** fingerprint, dedupe across audits, severity engine (Doc 03 §0.1), standards tags, lifecycle: acknowledge, accept risk and false positive **with required justification**, "verified resolved" only with evidence (no manual Resolved) | Findings list + detail pages live; lifecycle rules covered by tests |
| 7 | 15–16 | **Coverage model:** `check_results` with the five states, planned vs assessed checks, score formula, score hidden below 80% coverage, "Partial assessment" badge, overall cap | Property tests: a skipped mandatory check always caps the score; Overview + Coverage pages live |
| 8 | 17–18 | **AppSec static (01):** Semgrep engine + 15–20 own JS/TS rules; **accuracy harness** that scores findings against the fixture ground truth | First precision/recall baseline report recorded |
| 9 | 19–20 | **Infra (13):** Dockerfile/IaC checks via Trivy config or Checkov. Hadolint is GPL, so run it only as a separate process and only after counsel confirms (Doc 13 §1 Q1). | Infra page live, or consciously cut (see §6) |
| 10 | 21–22 | Remaining screens: audit history + compare, project detail, tech inventory, risk and trends. Empty states and error states everywhere. Accessibility pass on all screens. | All Phase 1 screens work on real data; axe checks pass |
| 11 | 23–24 | **Reports** HTML + JSON (+ CSV): commit/ZIP hash, timestamp, scanner manifest, "Modules not assessed", "Limitations and assumptions" (cannot be generated without them). Audit log. Retention + "Delete source now" with typed confirmation. | Report preview + reports list live |
| 12 | 25–26 | Hardening: audit **our own repo in CI** (dogfooding), mock-data CI check, internal security review of ingestion + isolation, TOTP MFA if time allows, accuracy report, book the external review | Acceptance list (§5) is all ticked |
| Buffer | 27–28 | Slippage, bugs, tuning | — |

> **Note (2026-12-01):** Sprints 6-12 were built in parallel as one wave (32 agents, 7 workstreams) instead of one sprint at a time, and are untested: nothing has been installed or run. Status per sprint: `docs/sprints-6-12-status.md`. Several "Done when" items (accuracy baseline, axe checks, acceptance list) need real runs and are not ticked.

## 5. Phase 1 acceptance (from Doc 12 — all must hold for G2)

- [ ] Tenant-isolation matrix and ZIP hostile-archive suites are green in CI
- [ ] Scanner sandbox policy tests are green (no network, read-only, non-root, limits enforced)
- [ ] Fixture accuracy gates met (Doc 10 §3) and a baseline report exists
- [ ] Coverage invariants pass (Doc 10 §5.5): a skipped mandatory check caps the score and shows "Partial assessment"
- [ ] Reports include commit or ZIP hash, timestamp, scanner manifest, not-assessed list, limitations
- [ ] UI shows only backend data (CI fails on mock-data imports outside tests); automated accessibility checks pass
- [ ] Our own repo has been audited by the product in CI
- [ ] Internal review of ingestion + isolation done; external review booked
- [ ] Alpha users are limited to your own and synthetic repos (G2 rule)

## 6. If you fall behind

Cut in this order, and keep the dates:
1. Module 13 Infra (Sprint 9)
2. CSV report
3. Python support (ship JS/TS only)
4. TOTP MFA (first week of Phase 2)
5. Audit-history "compare" screen

Do **not** cut the items under "Never cut" in §2. Move the date instead.

## 7. Working rhythm with Claude

- **Start each sprint** by pointing Claude at the matching spec sections (e.g. Sprint 4: Doc 03 Module 06, Doc 06, Doc 07 findings endpoints) and ask for a short task list first.
- **Ask for tests first** for the safety rules (RLS, ingestion, coverage, lifecycle). Review those tests yourself: they are the product's promises.
- **Keep the mockups as the UI source of truth.** Claude can turn each screen into Next.js components that read the real API.
- **Your own work that Claude cannot do for you:** choosing which findings are real when labelling the fixtures, judging security-review results, legal questions, and deciding when a sprint is truly done.
- **Weekly:** run the accuracy harness and the CI suite; write down what changed. End of every sprint: a 15-minute demo to yourself against the "Done when" column.

## 8. Do these before Sprint 0

1. **Name the product** (the mockups say "[Product name]").
2. Confirm MVP languages: JS/TS first, Python second (recommended).
3. Choose the cloud and region for the alpha, or start local-only until Sprint 12.
4. **Start the legal review now** (Doc 13 §1). It is not needed for the alpha, but it is needed before real customers (G3) and it takes weeks.
5. Create the repo structure (`apps/web`, `apps/api`, `workers/`, `fixtures/`, `docs/`) and commit this plan.

## 9. After Phase 1

Phase 2 (GitHub integration, code quality, architecture diagrams) is the next big step; see Doc 12. With one person, expect Phase 2 to take about 4–5 months.
