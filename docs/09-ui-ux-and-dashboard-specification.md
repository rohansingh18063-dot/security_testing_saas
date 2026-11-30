# Document 09 — UI/UX and Dashboard Specification

Status: DRAFT · Date: 2026-11-30 · Depends on: Doc 02 §5.8, Doc 03, Doc 06, Doc 07
Rule for the whole UI: **every number, chart and status is computed from stored backend results.** No seeded or placeholder data ships in production builds; empty states are real empty states.

## 1. UX principles

1. **Coverage is first-class.** Passed ≠ not checked. Five outcome states are always visually distinct: Passed (check mark), Failed (cross), Not assessed (dashed outline, "?" icon), Not applicable (dash), Error (warning). Colour is never the only signal.
2. **Qualified language.** UI says "No issues found in assessed scope", never "secure". Production readiness reads "Not ready / Conditionally ready / Ready based on assessed scope".
3. **Evidence one click away.** Every finding links to code, scanner, rule version, and severity basis.
4. **AI is labelled.** AI text carries an "AI-generated" badge and a link to underlying evidence; AI never shown as the source of severity.
5. **Approve, don't surprise.** Anything that writes to a repo, runs customer code, or hits a live target requires explicit confirmation showing exactly what will happen.
6. **Progressive disclosure.** Plain-language summary → technical detail → raw evidence.
7. Accessible (WCAG 2.2 AA target, keyboard-first, screen-reader tested) and responsive. Dark/light themes. We run our own accessibility module on the app.

## 2. Information architecture

```
Overview
Projects ─ Project detail (Summary · Audits · Findings · Architecture · Versions · Settings)
New Audit (wizard)
Security Center      (Modules 01,02,03,05,06,13,20 views)
Performance Center   (Modules 07,08; static estimate vs runtime measurement kept separate)
Architecture Explorer (Module 10 diagrams)
Findings (cross-project)
AI Fix Center        (patches pipeline)
Reports
Audit History
Integrations
Settings (Profile · Org · Members · Tenant policy · Retention · Billing · Audit log)
```

## 3. Score model shown in UI (transparent)

Scores are shown **with** their coverage. Each score tile: value, `coverage %`, "How is this calculated?" popover with the live formula and inputs.

```
module_score  = 100 − Σ(severity_weight × confidence_factor × count_capped)   (weights below are initial and versioned; they are shown in-app via the formula popover and stored in `score_summary`; Doc 03 defines severity, not scores)
coverage      = assessed_checks / planned_checks                (not_applicable excluded from both)
displayed     = module_score  ONLY IF coverage ≥ 80%, else shown as "n/a — insufficient coverage"
overall_cap   = min(overall, 100 × coverage_weighted_by_module_criticality)
```
Severity weights (initial, tunable, versioned): Critical 25, High 10, Medium 3, Low 1, Info 0; confidence factor: confirmed 1.0, likely 0.7, potential 0.3, FP-candidate 0. Constraint: **a score of 100 is impossible unless coverage is 100% of planned checks and the plan included all mandatory checks.** Any skipped mandatory check ⇒ badge "Partial assessment" on every score. Weights/caps are versioned in `score_summary` so old reports stay reproducible.

Dashboard scores: Security, Performance (source estimate and runtime shown as separate gauges; runtime absent ⇒ "Not measured"), Code quality, Reliability, Production readiness (verdict, not a number).

## 4. Screens

### 4.1 Overview (org-level)
- Tiles: projects, open Critical/High, resolved last 30d, audits running.
- **Risk distribution** (stacked bar by severity × classification).
- **Trend** of open findings over audits (line; annotated with audited commit).
- **Coverage health:** % of audits with ≥1 `not_assessed` mandatory check; list "Top unassessed reasons" (e.g., no live target, Mode B off) with CTAs to enable (respecting policy).
- Recent scans (status, commit/ZIP hash, duration), module-wise status matrix.
- Empty state: "Connect a repository or upload a ZIP" — no demo data.

### 4.2 Projects list / detail
List: name, source (GitHub/ZIP), main branch, last audited version (short SHA or ZIP hash), detected tech chips (with confidence), last audit status, open Critical/High.
Detail header: repo URL & owner, branch, **audited commit/archive hash**, project type, last audit time, status, scan history sparkline. Tabs as in §2. Tech inventory table shows evidence file per detection and "unknown/unsupported" items explicitly.

### 4.3 New Audit wizard
1. **Source:** pick connected repo→branch→commit, or upload ZIP (shows limits up front; validation progress; rejection reasons are specific).
2. **Profile & modules:** Quick/Standard/Deep/Custom. Modules grouped by mode with badges: *Repo-only*, *Runs project tests*, *Needs live target*.
3. **Plan preview** (calls `/audits/plan`): "Will run" and "Will NOT run (and why)" lists, estimated time and AI cost, tenant data policy in effect (which LLMs may see redacted snippets).
4. **Authorizations** (only if relevant): Mode B consent (runs your tests in an isolated sandbox); live-target ownership verification (DNS TXT/file), caps, and attestation checkbox with production-host warning.
5. **Confirm** → progress screen (SSE): per-module cards with live state, cancel button, partial results as they arrive.

### 4.4 Security Center
Tabs per domain (AppSec, AuthN/Z, API, Dependencies, Secrets, Infra, AI/LLM). Each shows: check list with five-state outcomes, findings grouped by CWE/OWASP tag, "standards view" toggle (OWASP Top 10 / ASVS / API Top 10 / LLM Top 10 categories with assessed/not-assessed per category — never implies compliance). Dependencies: inventory table, SBOM download, upgrade plan, license summary, vuln DB freshness timestamp. Secrets: masked evidence, rotation checklist, "in git history" flag.

### 4.5 Performance Center
Two clearly separated panels: **Source-based estimates** (labelled "Estimate") and **Runtime measurements** (Lighthouse lab data, load-test percentiles; labelled with environment, date, and target). Runtime panel empty state explains requirements (live target + verification). Load tests show profile, caps applied, p50/p95/p99, error rate; disclaimer that results reflect the tested environment only.

### 4.6 Architecture Explorer
Diagram selector (system, folders, modules, API flow, DB ER, auth flow, integrations). Mermaid rendering from stored edges; **solid = evidence-based, dashed = inferred**; click edge → shows `file:line` or the inference note; filter "evidence only". Export SVG/Mermaid. Large graphs: collapse by package, search, zoom.

### 4.7 Findings
- Table + detail drawer. Columns: severity, title, module, classification, status, file:line, first/last detected, standards tags.
- Filters: module, severity, classification, status, standard, file path, audit; free-text search; saved views.
- Detail: description, **severity basis** (CVSS vector, EPSS, KEV, reachability, adjustments), confidence, code evidence (highlighted, masked for secrets), root cause, impact, exploitability, recommended fix, verification method, history across audits (first/last detected, reopen count), scanner & rule version, AI explanation (labelled, collapsible).
- Actions: Acknowledge; Accept risk / Mark false positive (**justification required**, optional expiry); Generate fix; Compare with previous audit; Copy link. `Resolved` cannot be set manually — "Verified resolved" appears only with verification evidence.
- Bulk actions limited to acknowledge/export; FP/risk acceptance never bulk without per-item justification (bulk allowed with one justification applied to a visible list, logged).

### 4.8 AI Fix Center
Pipeline board: *Suggested → Generated → Approved → PR opened → Verification* with states `verified | not verified | regressed | rolled back`. Patch view: side-by-side before/after diff, rationale, suggested tests, **new-dependency warnings**, files touched, pre-apply checks results. Buttons: Approve (explicit confirmation modal naming branch and repo), Apply (creates branch+PR), Verify, Rollback. Verification panel shows: fingerprint absent (yes/no), tests (passed/failed/not run — "no test evidence"), new findings introduced. ZIP projects: download patch/patched ZIP instead of PR. Disabled-state explains which tenant setting must be enabled.

### 4.9 Reports
Generate (HTML/JSON/CSV/PDF), list with audited version, timestamp, scanner manifest hash, size, expiry; signed download. Preview shows required sections (Doc 02 §5.7): includes **"Modules not assessed"** and **"Limitations and assumptions"** always, and cannot be generated without them.

### 4.10 Audit History
Timeline by project; compare any two audits (new/resolved/regressed); per-audit coverage summary; filter by branch/profile/status.

### 4.11 Integrations
GitHub App (install, repo access list, revoke, permission level shown: read vs branch-write), webhook, Slack/email notifications, Sentry/OTel import (P2), API tokens. Each shows scopes granted and last-used.

### 4.12 Settings
Org & members/roles; **Tenant policy** (LLM policy with plain-language effect and current sub-processor list, budget, toggles for remediation, Mode B, live scans — each with a consequences summary); retention and "Delete source now"; audit log viewer/export; billing/usage (P2); security (MFA enrolment, sessions, tokens).

## 5. Key components and states

| Component | Spec |
|---|---|
| OutcomeBadge | 5 states, icon+text+colour; tooltip with reason code (`no_live_target`, `unsupported_framework`, …) |
| SeverityBadge | Critical/High/Medium/Low/Info + confidence/classification chip |
| ScoreTile | Value, coverage %, "Partial assessment" flag, formula popover |
| CodeEvidence | Syntax highlight, line anchors, masked tokens, copy disabled for masked secrets |
| DiffViewer | Split/unified, file tree, comment-free (review happens in PR) |
| ArtifactLabel | "AI-generated" badge on any model text |
| PlanPreview | will-run / will-not-run with reasons |
| EmptyState | Explains what produces data; never fake data |
| ErrorState | Human message + request_id; never stack traces |

Loading states use skeletons; long jobs show progress with module-level granularity; errors per module don't blank the page (partial results render with error badges).

## 6. Responsiveness, accessibility, i18n

- Breakpoints: ≥1280 full layout; 768–1279 collapsible side nav and drawer detail; <768 stacked cards (tables become list cards), diff viewer unified-only.
- Keyboard: full table/drawer/modals navigation, visible focus, skip links; diagrams provide a text/table alternative (edge list).
- Contrast AA in both themes; severity not colour-only; reduced-motion respected.
- Copy in plain language with a glossary for security terms; English first, i18n-ready strings.

## 7. Security-relevant UI requirements

Strict CSP; no inline scripts; all rendering of repo-derived text escaped (filenames, code, AI output) — treated as hostile; markdown from AI sanitized; links from AI output not auto-clickable; destructive actions require typed confirmation (delete project/snapshot/org); session timeout with re-auth for policy changes and remediation approvals when org requires step-up.

## 8. Acceptance criteria for the UI (maps to Definition of Done #10)

1. Each screen is wired to real endpoints (Doc 07); a CI check fails builds containing mock-data imports outside test directories.
2. E2E tests (Playwright) on fixture audits verify: coverage states render correctly; a not-assessed mandatory check caps the score; FP requires justification; resolved can't be set manually; plan preview matches executed plan; ZIP rejection reasons display.
3. Automated accessibility checks (axe) pass on all screens; manual keyboard and screen-reader pass on critical flows before release (automation is a subset, not proof of conformance).
4. Visual regression on the five-outcome-state components.

## 9. Open items

1. Final score weights (calibrate on fixture corpus, then publish).
2. Design system/branding and component library choice.
3. Whether org-level "risk acceptance" needs approver workflow (enterprise).
4. Mobile scope (read-only monitoring recommended; remediation approvals desktop-only at first).
