# Architecture summary for enterprise security reviewers

Prepared for: gate G3 (design-partner beta) security questionnaire pack, docs/12 section 2a.
Date written: 2026-12-02. Source state: repository at c:\saas_TESTING, nothing committed, Phase 1 and 2 tested locally, Phases 3-7 merged but not yet tested (see section 9).

Read this first: no production environment exists. The platform has only run on one developer machine (Windows 11, Docker Desktop) against fake or fixture data. Hosting vendor, region and sandbox technology for production are not chosen (docs/04 section 11, docs/11 section 12). Anything about production below describes the design, and is marked DESIGN. Anything about behaviour we observed is marked OBSERVED with an evidence ID from evidence-index.md (E-nn).

Status words used in this pack: see the key in standard-questionnaire-answers.md.

## 1. What the product does

A multi-tenant web service that audits customer source code (uploaded as a ZIP, or cloned from GitHub through a GitHub App) with static scanners and reports findings, coverage and a score. In the design-partner beta it does not execute customer code (Mode B), does not scan live sites (Mode C) and does not write to customer repositories. Those features are built but switched off (section 8).

## 2. Components

| Component | Role | Where it runs (current local setup) |
|---|---|---|
| Web app (Next.js) | UI, session cookie, report viewer; strict CSP set in middleware | host process |
| API (NestJS modular monolith) | Auth, orgs, projects, audits, findings, reports, orchestration, LLM gateway | host process |
| PostgreSQL 16 | All tenant data; row-level security on `org_id` | container |
| Redis | Login throttle, queue (BullMQ) | container |
| Object storage (S3 API) | Uploaded archives, snapshots, reports, SBOMs. Local stand-in is rustfs (D-2026-32, owner has not confirmed) | container |
| Ingest sandbox | Validates and extracts ZIPs; no network, read-only root | per-job container |
| ClamAV | Malware scan of uploads before a snapshot is usable | container (optional long-running clamd) |
| Audit worker | Runs scanner containers (gitleaks, Trivy, Semgrep, quality, history scan) and posts results to the API | host process |
| Scanner containers | One image per engine; no network, read-only workspace | per-job container |
| LLM gateway (in API) | Only path to any model; policy tiers, redaction, budgets. OFF by default | in API process |

Source: docs/04 sections 3 to 6 (design), docs/HANDOFF.md (what runs locally).

## 3. Trust zones (DESIGN, from docs/04 section 4)

| Zone | Contents | Rule |
|---|---|---|
| Z0 Internet | Browsers, GitHub, scan targets | Untrusted |
| Z1 Edge and control plane | Web, API, Postgres, orchestrator, LLM gateway | Trusted; never executes customer code; never mounts customer source |
| Z2 Ingestion sandbox | Archive validation, extraction, AV scan | Customer bytes are handled only here |
| Z3 Scan workers | Scanner containers | Untrusted data; no egress; ephemeral |
| Z4 Build/test sandbox (Mode B) | Customer build and tests | DISABLED; needs gate G4 (independent escape test) |
| Z5 Live-target runners (Mode C) | Lighthouse, ZAP, k6 | DISABLED; needs gate G5 |

Rules: workers hold no database credentials. They hold only a per-job, HMAC-signed, expiring token bound to one audit, snapshot or deletion and limited to one scope (`detect`, `audit`, `delete`, `ai`). Workers write only through the API (unit-tested in E-07; internal endpoints answering 401 without a token was seen in the end-to-end run E-08; the review checklist items in E-10 are not yet signed off).

Honest gaps to the design: (a) the control plane and sandbox fleet are not on separate accounts or networks because there is no production deployment; (b) the local Docker Desktop setup cannot enforce an egress allow-list of github.com:443 only, and the GitHub clone token is visible in `docker inspect` (E-04); (c) `/v1/internal/*` must be blocked at the network edge at deploy time, and today the token is the only gate (docs/HANDOFF.md, owner decision list).

## 4. Data flow: ZIP audit

1. User uploads a ZIP over HTTPS to the API (session cookie + CSRF token). The API enforces a size cap while streaming and builds the object key itself from org, project and server-generated IDs (never a client file name). It writes the raw archive to the `uploads` bucket.
2. An ingest worker runs the ingest sandbox container on the archive: path, symlink, size, ratio, depth, file-count and nested-archive checks during streaming extraction; CRC check. Any violation rejects the whole archive.
3. ClamAV scans the extracted tree. A scan error fails closed (upload ends `error`, never `clean`).
4. A snapshot (extracted tree) is stored in the `workspaces` bucket under `tenants/{org}/...`.
5. The orchestrator plans the audit (which checks will and will not run) and enqueues module jobs. Queue payloads carry IDs only, not source.
6. The audit worker starts scanner containers: no network, read-only root and workspace mount, dropped capabilities, resource limits, non-root, no secrets in the environment.
7. Scanner output is normalised in the worker; the worker posts findings to the API with its job token. A module that fails, times out or returns nothing is recorded as `error`, never `passed`.
8. The API re-masks secret evidence, applies a database CHECK constraint (module 06 evidence must equal the fixed mask), de-duplicates, computes severity, coverage and score, and writes rows under the tenant's `org_id`.
9. Reports (HTML, JSON, CSV, optionally PDF) are rendered from masked data; downloads need a session and a 5-minute signed token.

Evidence: E-05 (hostile ZIP corpus 56/56), E-06 (isolation 955/955), E-08 (end-to-end smoke 85/85, 201/201). Not yet exercised: Linux, an external reviewer, a real object-store product of the intended type.

## 5. Data flow: GitHub repository audit (Phase 2)

A GitHub App (read-only by default) is linked to an org. The control plane fetches a short-lived installation token; a clone container fetches the repository at a pinned commit; a history bundle and manifest are stored; a history secret scan runs. Webhooks are verified before use.

OBSERVED only against a fake GitHub server (E-09). Not tested: a real GitHub App install, revoke, real webhook payloads, rate limits, cloning from github.com. Known blocker for real customers: installation ownership proof is not built (first org to link an installation wins, migration 0020; D-2026-27 open item).

## 6. Where customer code and data live

| Data | Location | Protection that exists today | Retention and deletion |
|---|---|---|---|
| Uploaded ZIP | Object store `uploads`, key under org and project | Server-built keys; org prefix; at-rest encryption is a property of the production object store and is NOT configured or verified by us (UNVERIFIED) | Org policy `source_retention_days` (default 30). "Delete source now" is owner-only, typed project name, deletion worker removes objects (D-2026-24) |
| Extracted snapshot | Object store `workspaces` | Same | Same |
| GitHub history bundle and manifest | Object store | Same | Deletion is NOT implemented (privacy-critical open item, E-03) |
| Findings, evidence | Postgres, RLS on `org_id` | Evidence for secrets is masked only (4 layers); no secret value is stored | Findings and audit history are kept after source deletion by design |
| Reports | Object store `reports` and `reports` table | Signed 5-minute links; size cap | `report_retention_days` (default 90); expired objects hidden by API; physical removal by the retention sweeper, which is NOT scheduled in the current build (D-2026-24 item 7) |
| Logs | Process logs | Policy: IDs, counts and reason codes only, no evidence, bodies, cookies or tokens | No log retention system exists yet |
| Backups | None exist | Backup, PITR and restore tests are not done (E-12) | Backup expiry aligned to deletion: not built. Deleting source does not remove copies in backups; customer terms must say so (D-2026-24) |

Deletion verification gap: the end-to-end run showed `source.deleted` logged, but object removal in the store, caches and the retention sweeper on seeded expired data were not verified (phase1-acceptance B18).

## 7. What leaves the platform

| Destination | What is sent | When | Status |
|---|---|---|---|
| Customer browser | Findings, reports (masked) | Always | Implemented |
| GitHub | Clone and metadata requests with installation token; PR creation only if remediation write is enabled | Only if the org links GitHub | Read path tested against a fake only; write path OFF |
| LLM provider | Redacted, size-bounded context snippets (not whole repositories) | Only if `FEATURE_AI_ENABLED=true` AND the org opted in; otherwise nothing | Code exists, OFF by default, never run against a real vendor |
| Vulnerability databases | Nothing is sent; Trivy runs offline from a locally downloaded DB; ClamAV signatures are downloaded | Database refresh jobs | Observed locally |
| Email / webhooks / billing provider | Notification metadata; billing identifiers | Only if enabled | Code exists, billing OFF, never run against a real provider |
| Scan targets (Mode C) | Probe traffic to a verified host | Only after G5 | OFF |

### LLM policy tiers (docs/llm-gateway.md section 3, D-2026-33)

| Tier | Meaning | Beta use |
|---|---|---|
| `zdr_only` (default) | Only providers and models for which the operator holds a zero-data-retention agreement and which do not train on API data | The only tier allowed for design partners (docs/12 section 2a) |
| `standard` | Vendor does not train on API data; owner must accept recorded terms | Not offered to partners |
| `byok` | Customer's own key, resolved from the secret manager | Not offered; needs operator to allow it |
| `self_hosted` | Operator-configured endpoint for named orgs | Not offered |

Controls (design and code, NOT run against a real vendor): redaction before every outbound call with a second pass that blocks the call if a secret pattern still matches; a fixed system preamble that treats customer text as data; no tools or function calling are sent; replies are schema-validated and rejected if they contain severity, status or verdict keys, so AI cannot change a result; no fallback to a weaker tier; per-audit and per-month budgets; call metering without prompt text. Limits we state ourselves: redaction is heuristic and can miss unusual secret formats; names and free-text personal data are not detected. As of today no ZDR agreement with any vendor exists in the repository (UNVERIFIED, owner and counsel item per OWNER-DECISIONS). For the beta, the recommended answer to a partner is: AI disabled unless a ZDR contract is in place.

## 8. Features that are built but OFF

| Flag | Feature | Gate | Gate status |
|---|---|---|---|
| FEATURE_AI_ENABLED | AI triage and explanations | G3 (contracts, counsel) | NOT MET |
| FEATURE_MODE_B_ENABLED | Run customer build and tests in a gVisor sandbox | G4 independent escape test | NOT MET |
| FEATURE_REMEDIATION_WRITE_ENABLED | Open PRs on new branches | G4 | NOT MET |
| FEATURE_LIVE_SCAN_ENABLED | Live site scans | G5 | NOT MET |
| FEATURE_BILLING_ENABLED | Metering and billing | none for beta | OFF |

Each flag defaults to false and only the exact string `true` enables it (E-13). Per-org opt-in and acknowledgement records are also required.

## 9. Maturity of each phase (what the evidence covers)

| Phase | Content | State |
|---|---|---|
| 1 | Auth, MFA (TOTP), RLS, ZIP ingestion, modules 06, 05, 01, 13, findings, coverage, reports, deletion | Built and tested locally (E-05, E-06, E-08). Not accepted: no axe, no external review (the AppSec precision gate now passes on vuln-next-blog, 1.00, after the JWT rule narrowing: docs/test-run/semgrep-jwt-narrow.md) |
| 2 | GitHub App, history scan, quality and architecture, API/DB analysis, suppressions, SARIF | Built and tested locally against a fake GitHub (E-09). Not accepted (E-02) |
| 3-7 | AI gateway, Mode B, remediation, live scan, SSO, BYOK, billing, compliance tooling | Merged, wired, unit-tested and run end to end against fake providers only (docs/test-run/PHASE37-SUMMARY.md); not accepted, gates G3-G6 NOT MET, all risky features OFF by default; never run against a real vendor, IdP or GitHub App |

CI workflows exist but have never run on GitHub. No external penetration test or independent review has happened. No SOC 2, ISO 27001 or other certification is held or claimed.
