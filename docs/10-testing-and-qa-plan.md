# Document 10 — Testing and Quality Assurance Plan

Status: DRAFT · Date: 2026-11-30 · Depends on: Doc 02 §9, 03, 05, 08, 09
Philosophy: a security-audit product is only as credible as its measured accuracy. We test the **platform** (software quality), the **detections** (precision/recall on real fixtures), and the **claims** (reports never overstate). Coverage percentages are tracked but never treated as proof of correctness.

## 1. Test pyramid and scope

| Layer | What | Tools (proposed; confirm at build) | Gate |
|---|---|---|---|
| Unit | Normalizer, fingerprinting, severity engine, score/coverage math, policy gate, redactor, schema validators, ZIP validators | Vitest | PR |
| Contract | Scanner adapters (golden output → normalized findings), LLM provider adapters (shared conformance suite), OpenAPI conformance | Vitest + schema validation; OpenAPI-driven property tests | PR |
| Integration | API ↔ Postgres (with RLS), queue, object store (MinIO), orchestrator state machine | Testcontainers | PR |
| End-to-end | UI flows on fixture audits | Playwright | Merge to main / nightly |
| Security | Tenant isolation matrix, ZIP corpus, sandbox policy, injection corpus, authz | Custom suites + our own platform scanning itself | PR + nightly |
| Detection accuracy | Fixture apps with ground truth | Custom harness | Release |
| Performance/load | Platform load, large-repo scans | k6 (separate process, internal) | Pre-release |
| Chaos/reliability | Worker kill, queue outage, provider failure | Fault injection | Pre-release |
| Accessibility | Our UI | axe + manual | Release |

## 2. Fixture corpus (the foundation)

Directory `fixtures/` (versioned, synthetic or permissively licensed; **never real customer code**). Each fixture has `GROUND_TRUTH.yaml` listing every intended vulnerability/true positive (rule, file, line, CWE, severity expectation) **and** the intentionally safe constructs (true negatives).

| Fixture | Stack | Purpose |
|---|---|---|
| `vuln-express-ts` | Express/TS, Postgres/Mongo | SQLi, NoSQLi, XSS, SSRF, IDOR, weak JWT, missing authz, CORS, open redirect, path traversal, command injection, secrets, vulnerable deps |
| `vuln-nest-multitenant` | NestJS | Cross-tenant query without tenant predicate, missing guards, webhook without signature/idempotency |
| `vuln-next-react` | Next.js | XSS sinks, header misconfig, bundle bloat, a11y defects, SEO defects |
| `vuln-fastapi` / `vuln-django` | Python | Injection, auth, deserialization, N+1, debug settings |
| `vuln-infra` | Docker/Compose/K8s/Terraform/GH Actions | Root containers, `latest` tags, privileged pods, unpinned actions, permissive IAM |
| `vuln-llm-app` | LLM SDK usage | Prompt injection exposure, LLM output to `eval`, over-privileged tool, key in code |
| `safe-*` (one per stack) | Same stacks, correctly implemented | **False-positive measurement** |
| `mixed-unknown` | Unsupported/mixed languages | Graceful degradation (`not_assessed` w/ reasons) |
| `monorepo-large` | Generated, ≥100k files | Scale, scoping, timeouts |
| `secrets-history` | Git history with committed-then-removed secrets | History scanning, masking |
| `inject-corpus` | Files with prompt-injection payloads | Doc 08 §3 resilience |
| `broken-archives/` | Zip bombs, traversal, symlinks, nested, truncated, EICAR | Ingestion safety |
| `tests-pass` / `tests-fail` / `tests-flaky` | Projects with test suites | Mode B and verification logic |

Real-world open-source projects (pinned commits, permissive license) are added as **uncontrolled benchmarks** for FP-rate sampling with manual review; results reported as estimates, not ground truth.

## 3. Detection accuracy method

- For each module and stack: **precision**, **recall**, **FP rate on safe fixtures**, measured against ground truth; reported per rule family and published (methodology + dataset version + date) in a public "detection methodology" page. Known false-negative classes documented per module (Doc 03 limits).
- Thresholds (initial, to be calibrated and recorded): rules enter default profile only if precision ≥ 0.8 on fixtures and FP rate on `safe-*` ≤ 5%; low-precision rules ship as `potential` classification or opt-in.
- Regression: any rule/scanner/version bump reruns the harness; precision/recall drop beyond tolerance blocks release.
- Scanner upgrades are controlled: new pinned digest → harness diff report reviewed.

## 4. Module acceptance tests (Definition of Done mapping)

Each module must provide automated tests proving each of the ten DoD points (Doc 02 §9):

| DoD item | Evidence in repo |
|---|---|
| 1 Scope documented | Module spec in Doc 03 + module README |
| 2 Supported tech documented | `supported-stacks.yaml` consumed by UI and detector |
| 3 Engine integrated | Adapter + container image digest in manifest |
| 4 Results normalized | Golden-file contract tests |
| 5 Findings contain evidence | Schema test: findings without evidence/location fail validation |
| 6 Severity logic documented | Severity rubric file + unit tests of each branch |
| 7 FP handling exists | Tests for path heuristics, suppression, FP marking, expiry |
| 8 Tests pass | CI green incl. fixture accuracy gates |
| 9 Limitations documented | Limitations section rendered in reports; test asserts presence |
| 10 UI wired to real backend | E2E on fixture audit; build check forbids mock data (Doc 09 §8) |

## 5. Platform test suites (priority order — security first)

### 5.1 Tenant isolation (blocks every release)
Matrix of **actors × resources × layers**: Org A user vs Org B project/audit/finding/report/patch/target/integration/audit-log via API (IDOR, filter bypass, cursor tampering), DB (queries without `app.org_id` return zero rows; attempt to bypass RLS with direct SQL as app role fails), object storage (signed URL for other tenant's key fails; prefix traversal), queue (job token for org A cannot write org B), cache (LLM cache never returns cross-tenant content), SSE streams, webhooks. Also: wrong-org resource returns `404`. Generated from the OpenAPI spec so every new endpoint is automatically included.

### 5.2 ZIP and ingestion security
Corpus run against the ingestion sandbox: zip bomb (high ratio and nested), traversal (`../`, absolute, Windows drive paths), symlink/hardlink escapes, device files, huge file counts, deep nesting, unicode normalization tricks, truncated/corrupt, password-protected, EICAR, oversize. Assertions: rejected with specific `archive_rejected` reason; no file written outside workspace; sandbox resource limits hit gracefully; no leftover files; control plane untouched.

### 5.3 Sandbox/worker
Policy tests: no network (egress probe fails), read-only FS, no host mounts, no metadata endpoint, seccomp denials logged, CPU/mem/time kill works, ephemeral cleanup verified, no credentials in env. Escape testing by independent party before Mode B enablement (gate).

### 5.4 Orchestration reliability
Worker killed mid-scan ⇒ job retried/errored, no duplicate findings (idempotency); cancel during each phase; timeout ⇒ `error` outcome (never `passed`); queue outage ⇒ audits persisted `pending` then reconciled; partial completion ⇒ `completed_with_errors` and report lists errored modules; retries don't re-bill LLM (cache/idempotency).

### 5.5 Coverage/score invariants (property-based)
For any generated set of check outcomes: score never 100 if any mandatory check ≠ passed/not_applicable; `not_assessed` never counted as passed; every planned check has exactly one outcome row at audit completion; report always contains "not assessed" and limitations sections; commit SHA/ZIP hash and timestamp present.

### 5.6 GitHub integration
Against a test GitHub App and sandbox org: install/revoke, repo/branch/commit selection, read-only default token scope verified, write only on remediation-enabled repos, branch naming, never default-branch push (attempt must fail even if code tries), webhook signature/replay, rate-limit handling, incremental rescan.

### 5.7 AI components (Doc 08 §9)
Policy-gate matrix per tenant policy; redaction with seeded secrets (assert placeholders in captured outbound payloads); injection corpus (assert no severity/status change); schema-invalid recovery; budget exhaustion behaviour; provider fallback within policy; cost regression per release; triage FP-reduction vs deterministic baseline on fixtures; patch-efficacy metrics.

### 5.8 Remediation and verification
Fixture findings → L2 patch → approval required (API test: apply without approval fails) → branch/PR → Mode B tests → re-scan. Cases: fix works (⇒ verified), fix doesn't remove finding (⇒ not verified), fix breaks tests (⇒ regressed), fix introduces new finding, tests absent (⇒ `fix_applied`, never verified), new dependency requires approval, rollback.

### 5.9 Reports
Golden-report tests: counts/severity in report equal DB; JSON schema valid; CSV round-trip; PDF contains required sections; secrets absent (grep for seeded secret values); version/timestamp/scanner manifest present; accuracy against fixture ground truth.

### 5.10 Live-target safety (Mode C)
Unverified domain rejected; RFC1918/link-local/metadata/localhost targets rejected (incl. DNS rebinding, redirects, IPv6 forms); caps enforced (VUs/RPS/duration); kill switch halts within N seconds; production-flag requires extra confirmation; all runs audit-logged.

### 5.11 Frontend
Playwright E2E for flows in Doc 09 §8; axe automated; visual regression for outcome/score components; CSP violations fail tests; XSS probes with hostile filenames/code/AI text.

### 5.12 Performance and scale
Targets (provisional, validate and record): Quick scan on 50k-LOC fixture p90 ≤ 10 min; `monorepo-large` completes within plan timeout or degrades gracefully with scoped coverage reported; API p95 < 500 ms for non-scan endpoints at defined load; worker autoscaling reacts to queue depth within target. Load test our platform with k6 against staging only.

### 5.13 Backup/restore and deletion (we obey what we audit)
Quarterly restore test of Postgres + object storage with evidence retained; deletion tests (DB, object store, caches absent; backups expire per schedule).

## 6. CI/CD quality gates

| Stage | Required |
|---|---|
| PR | Lint, typecheck, unit, contract, integration, tenant-isolation (fast subset), secret scan, dependency scan, SAST (our own rules + engine), license check, OpenAPI drift/breaking-change check, container image scan |
| Main | Full E2E, accuracy harness subset, SBOM + provenance + signed images |
| Nightly | Full tenant matrix, ZIP corpus, injection corpus, chaos subset, accuracy full run |
| Pre-release | Load, chaos, restore test, independent security review items closed, accuracy deltas reviewed, accessibility manual pass |

Flaky tests are tracked; a test flaking twice is quarantined with an owner and deadline, not ignored.

## 7. Defect and release policy

Severity of platform defects: S1 (cross-tenant exposure, sandbox escape, false "verified/passed" claim, secret leakage) blocks release and triggers incident process; S2 (wrong findings counts, broken scans) fix before release; S3/S4 scheduled. **A false claim of "passed/verified" is treated as a security bug.** Release checklist includes: accuracy report, known-limitations list updated, vendor/LLM terms re-verified, license inventory (Doc 01 §3) reviewed.

## 8. Dogfooding

Every PR to our own repo is audited by the platform (T1 modules). Findings above threshold block merge; false positives we meet become fixtures.

## 9. Open items

1. Final precision/recall thresholds after first calibration run.
2. Choice of property-testing and mutation-testing tools (mutation testing recommended for severity/score engines).
3. Independent penetration-test vendor and timing (before Mode B and before GA).
4. Public detection-methodology page scope.
