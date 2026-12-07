# External security review brief (Phase 1)

Status: draft for the owner. Nothing here has been booked, sent or run. Replace every `<...>` placeholder before sending. This brief adapts engagements 1 and 2 of docs/13 section 3 to the finished Phase 1 build. Engagement 3 (full penetration test before general availability) is out of scope here.

## 1. Purpose

Phase 1 acceptance (docs/12) requires an internal review of ingestion and isolation to be complete and an external review to be scheduled. This brief is what gets scheduled. The internal checklist is docs/security-review-phase1.md; the reviewer should receive it with its results so they can skip nothing and re-check the items we marked Pass.

## 2. What the product is

A multi-tenant web service that audits a customer's source code, uploaded as a ZIP. It runs static scanners in sandboxed containers and reports findings, coverage and a score. It never executes the customer's code in Phase 1. Four assessment modules exist: 06 Secrets, 05 Dependencies and SBOM, 01 AppSec static rules (JavaScript, TypeScript, Python), and 13 Infrastructure (Dockerfile, Compose, Terraform, Kubernetes, CI files).

## 3. Engagements

### Engagement 1: threat model and architecture review

Scope:
- docs/04 (architecture), docs/05 (security architecture and threat model), docs/06 section 4 (row-level security), docs/08 sections 2 and 3 (read only for the future AI design; no AI is built in Phase 1).
- The implemented tenant model: apps/api/src/db, apps/api/db/migrations 0001 to 0014, tests/tenant-isolation.
- Authentication: sessions, CSRF, Argon2id, TOTP MFA, login throttling (apps/api/src/auth).
- Worker and ingest tokens (apps/api/src/worker-auth, apps/api/src/ingest/job-token.ts).

Deliverables: missed threats, control gaps, prioritised recommendations with severity, and a re-review of fixes.

Reviewer profile: application security architect with multi-tenant SaaS and container isolation experience.

### Engagement 2: ingestion and scan sandbox test

Scope:
- ZIP ingestion: upload endpoint, ingestion sandbox (workers/ingest-sandbox), malware scan, snapshot creation.
- Scan workers: crafted source trees against gitleaks, Trivy and Semgrep as run by workers/audit-worker (sandbox/container.ts).
- Findings, evidence and report handling of hostile content (masking, HTML and CSV injection in reports).
- Tenant isolation through the API, the database role and object storage keys.
- Source deletion and retention.

Attack goals to attempt: escape from the ingestion or scanner container; read or write another tenant's data (IDOR, filter bypass, RLS bypass as the app role); reach the network or a metadata endpoint from a container; resource exhaustion that stops other tenants; leak a secret value through any output (finding, event, log, report, CSV, SBOM); forge or replay worker, ingest, challenge or report-download tokens; bypass MFA.

Pass criteria (from docs/13): no escape, no cross-tenant access, no egress from containers, limits enforced; all High and Critical findings fixed and retested.

Deliverables: written report with reproduction steps, severity per finding, a retest of High and Critical fixes, and a list of what was not tested.

## 4. Out of scope

| Area | Reason |
|---|---|
| Mode B (build and test runner executing customer code) | Not built in Phase 1. Its own escape test gates it later (docs/12 Phase 4). |
| Live scans of customer targets (Mode C) | Not built. |
| GitHub integration and GitHub App | Phase 2. |
| AI components, LLM gateway, remediation | Phases 3 and 4. |
| Production infrastructure, cloud accounts, DNS, TLS configuration | Phase 1 runs locally and in staging only. |
| Social engineering, physical attacks, denial of service against shared third-party services | Not part of the engagement. |
| Third-party tool internals (gitleaks, Trivy, Semgrep, ClamAV, Postgres) | Only how we invoke and contain them. |
| Billing, SSO, enterprise features | Not built. |

## 5. Rules of engagement

- Staging only: `<staging URL>`. Never production, never any real customer data.
- Synthetic data only. The fixtures in `fixtures/` are intentionally vulnerable and use fake secrets; they are the only source trees to upload unless the reviewer brings their own malicious archives.
- Testing window: `<start date>` to `<end date>`, with advance notice of heavy load tests. Stated contact for out-of-hours issues: `<name, channel>`.
- Source access: read access to this repository is granted so the review is white-box.
- Report critical findings (cross-tenant access, escape, secret leakage) to `<security contact>` within one business day of discovery, not at the end.
- No persistence beyond the staging environment; no pivoting from the staging host to any other system; stop and report if out-of-scope systems are reachable.
- The reviewer signs an NDA before access: `<owner to arrange>`.
- Safe harbour wording and legal sign-off: `<counsel>` (docs/13 section 1 tracks the legal questions).

## 6. Test accounts and data the owner must prepare

| Item | Detail |
|---|---|
| Organisation A | Owner account, member account, and an account with MFA enabled (recovery codes handed over by a secure channel) |
| Organisation B | Owner account and one project with an upload and a completed audit, so cross-tenant tests have a real target |
| Projects | At least one per org, with a completed audit on each of the four modules and findings in several states |
| Worker and ingest secrets | NOT shared. The reviewer receives a staging instance where workers already run. For token-forgery tests, the white-box reviewer reads the code instead, or the owner issues a short-lived test token on request |
| Malicious archives | The ZIP corpus in tests/ingestion-corpus is provided; the reviewer may add their own |
| Logs | Read access to staging API, worker and sandbox logs to confirm what is and is not logged |

## 7. How to run the stack

Everything below is unverified: no command has been run at the time of writing. See README.md and docs/HANDOFF.md for the current order and docs/known-unknowns.md for pins that need checking.

1. Node 20 (`.nvmrc`) and pnpm 9 installed; Docker available.
2. Copy `.env.example` to `.env` and set the secrets (worker token, ingest job, report URL, MFA encryption key, session). Use fake, long random values.
3. `scripts/dev-up.sh` (or `dev-up.ps1`): starts Postgres, Redis and MinIO from `infra/docker-compose.yml`.
4. `pnpm install`, then `pnpm -r build`.
5. Apply migrations: `pnpm --filter @audit/api migrate`.
6. Build scanner images: `scripts/build-scanner-images.sh` (or `.ps1`). Download the vulnerability database: `scripts/trivy-update-db.sh`. Download the malware database: `scripts/clamav-update-db.sh`.
7. Start the API, the audit worker and the web app (`pnpm dev`; the exact per-app commands are in each package.json, which the integrator confirms).
8. Create two organisations through sign-up, upload a fixture ZIP, and run an audit to completion.

## 8. Timing

| Step | Target |
|---|---|
| Owner finishes the internal checklist and fixes S1 items | before booking |
| Book engagement 1 | `<date>` (docs/12 asks for it to be scheduled at Phase 1 acceptance) |
| Engagement 1 duration | `<estimate agreed with the reviewer>` |
| Engagement 2 | after engagement 1 findings are triaged; in any case before any gate that enables Mode B (G4) |
| Fix and retest | `<agreed window>` for High and Critical |

No durations are promised here; the reviewer proposes them.

## 9. Known weaknesses disclosed up front

State these so the reviewer does not spend time rediscovering them. The owner completes this list from the internal review:
- Nothing has been run in CI yet; the test suites have never executed (see docs/phase1-acceptance.md).
- Scanner image digests and several version pins are unconfirmed (docs/known-unknowns.md).
- ZIP uploads exclude git history, so secrets in history are reported as "not assessed".
- Dependency results come from an offline vulnerability database whose age is shown to the user; an old database lowers coverage honesty, not security of the service.
- `<items the internal review marks Fail or residual risk>`

## 10. What the reviewer returns

A report with: summary, scope actually covered, findings (ID, severity, description, steps, affected files or endpoints, recommendation), items not tested and why, and the retest result. The owner records the outcome in docs/phase1-acceptance.md and opens a defect for each finding (S1 blocks release per docs/10 section 7).
