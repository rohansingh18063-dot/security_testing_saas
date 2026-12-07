# Standard security questionnaire answers (SIG-lite / CAIQ-style)

Date written: 2026-12-02. Owner of this pack: product owner (solo founder). Evidence IDs (E-nn) point to evidence-index.md.

## Read this before using any answer

- There is no production service yet. The product has run only on one developer machine against fixtures and fake providers. Answers describe what exists in the repository and what was observed there.
- We hold no certification and no attestation: not SOC 2, not ISO 27001, not PCI, not HIPAA, not FedRAMP. We do not claim compliance with any framework. We have SOC 2 readiness tooling that tracks evidence and gaps (E-18); it is not an assessment.
- Nothing has been independently verified. No external penetration test, code review or audit has happened.
- Mark any answer you cannot back with a file as UNVERIFIED. Do not upgrade a status without new evidence and a date.

## Status key (use exactly these)

| Label | Meaning |
|---|---|
| Implemented and tested locally | Code or document exists and a test or run on the developer machine exercised it. Evidence is cited. Not independently verified. |
| Implemented not independently verified | Exists and was reviewed or read, but there is no test or run that proves it works, and no third party has checked it. In this pack it also covers code that is built and wired but whose test run is pending. |
| Planned | Designed in docs, or code is staged but disabled and untested. Do not rely on it. |
| Not applicable | The question does not apply to this service or beta scope. Reason given. |

Where an answer mixes states, each part is labelled separately.

## 1. Governance and compliance

| # | Question | Answer | Status | Evidence |
|---|---|---|---|---|
| 1.1 | Do you hold SOC 2, ISO 27001 or similar? | No. We do not hold any certification or audit report. Design intent is to enable SOC 2 (security, confidentiality) later. We keep a readiness evidence tool and gap list; it does not create compliance. | Planned | E-18, docs/05 section 4.8 |
| 1.2 | Information security policy set? | No formal policy set exists. Engineering rules are in docs and decisions. UNVERIFIED that any would satisfy an auditor. | Planned | E-12 |
| 1.3 | Independent penetration test? | None done. Drafts of requests for proposal for an ingestion and isolation review and a sandbox escape test are prepared; nothing booked. | Planned | E-11, docs/launch-prep/pentest/ |
| 1.4 | Dedicated security staff? | No. One owner builds and operates with AI-assisted development. | Not applicable (no team) but a risk we disclose | E-03 |
| 1.5 | Background checks, security training? | No employees or contractors today. | Not applicable | E-03 |
| 1.6 | Privacy / GDPR role | Intended role: processor for customer code and any personal data in it. DPA and counsel review are not done. | Planned | docs/05 section 4.8, E-12 |
| 1.7 | Data protection impact or legal review of terms, DPA, incident-notification duties | Not done. | Planned | E-12 |

## 2. Access control and authentication

| # | Question | Answer | Status | Evidence |
|---|---|---|---|---|
| 2.1 | Password storage | Argon2id. Login errors do not reveal whether an email exists. | Implemented and tested locally | E-07, E-08 |
| 2.2 | MFA for customers | TOTP (RFC 6238 vectors pass), recovery codes stored as keyed hashes, single-use replay block in SQL, code required to disable. Optional per user. | Implemented and tested locally (unit, DB, API run; no real browser) | E-07, E-10 section 7 |
| 2.3 | Organisation-enforced MFA, OIDC SSO, custom roles | Code is merged and wired, not tested yet. SAML and SCIM are out of scope. | Planned | E-19 (docs/sso.md) |
| 2.4 | RBAC | Two roles today: owner and member. Server-side checks, deny by default; owner-only actions (policy, source deletion). Per-endpoint role matrix not tested end to end. | Implemented and tested locally (partial) | E-08, phase1-acceptance B4 |
| 2.5 | Session management | Cookie is HttpOnly, SameSite, hashed server-side, rotated on login, revoked on logout, idle timeout (migration 0014). Redis-based login throttle (5 attempts per 15 minutes per IP and email). Not tested: real browser, throttle against real Redis under attack, behaviour with Redis down. | Implemented and tested locally (partial) | E-07, phase1-acceptance B1, B3 |
| 2.6 | CSRF protection | Global guard on state-changing methods. Internal routes accept only job tokens, no cookies. | Implemented and tested locally | E-07, E-08 |
| 2.7 | Service-to-service auth | HMAC-signed, expiring job tokens bound to one audit, snapshot or deletion, with per-route scope; distinct secrets per token family; minimum length checked at boot. mTLS between services is not built. | Implemented and tested locally (tokens); Planned (mTLS) | E-07, E-10 section 4 |
| 2.8 | Staff and production access | No production exists. Policy intent: SSO plus MFA, no standing access, just-in-time elevation. Support access to customer data is customer-granted and time-limited in code, with staff identified only by a token label with no MFA. | Planned | docs/11 section 9, E-14 |
| 2.9 | Periodic access reviews | Not done; no accounts to review. | Planned | E-12 |

## 3. Tenant isolation

| # | Question | Answer | Status | Evidence |
|---|---|---|---|---|
| 3.1 | How is customer data separated? | Logical separation in a shared database with PostgreSQL row-level security (ENABLE and FORCE, USING and WITH CHECK) on every tenant table; organisation comes only from the session or the job token; per-tenant object-store prefixes with server-built keys. No per-tenant database or compute. | Implemented and tested locally | E-06 |
| 3.2 | How is isolation tested? | A cross-tenant test suite runs against real PostgreSQL 16: 955 tests passing over migrations 0001-0020; end-to-end checks showing foreign-org project, upload, audit, finding and SBOM requests return 404. A catalogue test checks every table with `org_id`. | Implemented and tested locally | E-06, E-08 |
| 3.3 | Isolation of tables added in Phase 3-7 (migrations 0021-0034) | Policies and tests are written and were run locally: tenant-isolation 1050/1050 in 19 files, migrations 0001-0034 apply twice from an empty volume. The catalog-level checks cover all new tables, but there are no per-table cross-tenant write tests for live, sandbox, llm, sso, billing and keys, and 4 global tables (compliance_*, status_*) have USING true for audit_app. | Implemented not independently verified | E-06, E-19 |
| 3.4 | Is isolation run in CI continuously? | A CI job exists. It has never run on GitHub, so there is no history. | Planned | E-16 |
| 3.5 | Do customers share compute? | Scans run in per-job containers destroyed after the job, never reused across tenants (design). Local setup uses Docker containers on a shared kernel. gVisor or microVM isolation is a production design item. | Implemented not independently verified (containers); Planned (stronger isolation) | E-04, docs/04 |
| 3.6 | External isolation test | None. | Planned | E-11 |
| 3.7 | Per-tenant encryption keys | Key hierarchy (KEK, per-tenant DEK, AES-256-GCM with context binding) is code only for small secrets such as BYOK keys, not for source or reports. | Planned | E-20 |

## 4. Encryption

| # | Question | Answer | Status | Evidence |
|---|---|---|---|---|
| 4.1 | Encryption in transit | Design: TLS 1.2+ at the edge, HSTS. No production edge exists. Local runs use plain HTTP on localhost. | Planned | docs/05 section 4.2 |
| 4.2 | Encryption at rest, database and object store | Depends on production hosting, which is not chosen. Not configured or verified. | Planned (UNVERIFIED) | docs/04 section 7 |
| 4.3 | Application-level encryption | TOTP seeds use AES-256-GCM with random IV and a key from the environment (32-byte key validated at boot). SSO verifier storage encrypted (code only). | Implemented and tested locally (MFA); Planned (rest) | E-07, E-19 |
| 4.4 | Key management and rotation | Local-development key provider only (refused when `NODE_ENV=production`). KMS integration, rotation jobs and break-glass procedure are code or design only. | Planned | E-20 |
| 4.5 | Secrets management | Secrets come from environment variables; `.env` is gitignored; `.env.example` contains fake values only. No managed secret store exists yet. | Implemented not independently verified | E-10 section 12 |
| 4.6 | Do you store customer secret values found in code? | No secret value is stored, logged or shown; evidence is masked (4 layers, including a database CHECK). A secret in an unusual format could in principle appear in non-secret fields such as code snippets of other modules; we have not claimed otherwise. | Implemented and tested locally | E-08, E-10 section 3 |
| 4.7 | Signed download links | Reports need a session plus an HMAC-SHA256 token valid 5 minutes, bound to the user. | Implemented and tested locally | E-08 |

## 5. Logging, monitoring and audit

| # | Question | Answer | Status | Evidence |
|---|---|---|---|---|
| 5.1 | Customer-visible audit log | Append-only `audit_log` (no UPDATE or DELETE grant) records policy updates, report creation, export, deletion request and completion; CSV export. Customers can read it. Authentication events and permission changes are not all logged yet: UNVERIFIED completeness. | Implemented and tested locally (partial) | E-08, E-10 section 12 |
| 5.2 | Log content policy | Logs contain IDs, counts, durations and reason codes; no bodies, cookies, tokens, evidence, MFA codes. Event payloads are truncated and depth-limited. | Implemented not independently verified | E-10 section 3.7, 12 |
| 5.3 | Central logging, retention, alerting, SIEM | None. No centralised log store, alert rules or on-call. Design lists metrics and alerts. | Planned | docs/11 section 7 |
| 5.4 | Immutable or WORM audit storage | Postgres append-only grants only. Export to WORM storage is design. | Planned | docs/04 section 7 |
| 5.5 | Time synchronisation, clock | Not applicable until hosting exists. | Not applicable | |

## 6. Incident response and business continuity

| # | Question | Answer | Status | Evidence |
|---|---|---|---|---|
| 6.1 | Incident response plan | An outline exists in docs/05 section 4.7. No runbooks, no named on-call, no tabletop. | Planned | E-12 |
| 6.2 | Customer notification timelines | To be set in the pilot agreement with counsel. No commitment is made here. | Planned | E-12 |
| 6.3 | Kill switches | Feature flags for AI, Mode B, remediation write, live scan, billing default off. Global live-scan kill switch is code only. A queue-pause switch is not built. None has been exercised. | Implemented not independently verified (flags); Planned (rest) | E-13, E-12 |
| 6.4 | Public status page and security contact | Status page code exists (untested). `SECURITY.md` says report privately to the owner; a contact address is still a TODO. | Planned | E-12, SECURITY.md |
| 6.5 | Backups and restore tests | None. No backup job, PITR or restore record. Target RPO 5 min and RTO 4 h are design numbers only. | Planned | E-12, docs/11 section 8 |
| 6.6 | Disaster recovery, availability SLA | No SLA offered. No multi-AZ environment exists. | Planned | docs/11 sections 7, 8 |

## 7. Vulnerability management

| # | Question | Answer | Status | Evidence |
|---|---|---|---|---|
| 7.1 | Dependency and image scanning of your own code | Dependabot configuration exists for npm and scanner images. The product can scan its own repository; the dogfood workflow has never run. Not a PR gate yet. | Planned | E-16 |
| 7.2 | Patch SLAs | Provisional design: Critical 7 days, High 30 days. Not committed to customers. | Planned | docs/11 section 9 |
| 7.3 | Penetration testing cadence | Design: external before GA and annually; independent sandbox escape test before Mode B. None done. | Planned | docs/11 section 9 |
| 7.4 | Vulnerability disclosure | `SECURITY.md` asks for private reports; no contact address yet; no bug bounty. | Planned | SECURITY.md |
| 7.5 | Known weaknesses today | Scanner images pinned by tag, not digest, in FROM lines; quality image has no lockfile; Node 20 end-of-life versus Node 24 used locally is an open owner decision; `github_webhook_purge` callable by any tenant session (limited to old rows). | Disclosed | E-04, E-03 |

## 8. Secure development lifecycle

| # | Question | Answer | Status | Evidence |
|---|---|---|---|---|
| 8.1 | Source control and review | Repository has no commits of the application yet (tree untracked); one commit of specification documents. Peer review does not exist (solo owner). A pull request template exists. | Not yet in place, disclosed | E-03 |
| 8.2 | Automated tests | About 3,300 unit and isolation tests plus 286 end-to-end checks passed locally in Phase 2 (shared 633, api 806, web 333, audit-worker 427, scanners 133, isolation 955, others). Phase 3-7 test run (2026-12-02, local, uncommitted tree): api 2422 tests in 166 suites, tenant-isolation 1050, web 623, shared 634, plus Phase 3-7 end-to-end checks against fake providers (54 with features off, 235 with them on, 9 with AI off again) and Phase 1-2 smokes 85/85 and 201/201 (docs/test-run/PHASE37-SUMMARY.md). No real vendor, IdP, GitHub App or browser involved. | Implemented and tested locally | E-21 |
| 8.3 | CI/CD | Workflows exist (check, fixtures, isolation, ingestion corpus, Semgrep rules, AI injection corpus, image build). Never run on GitHub. Third-party actions are referenced by major version tag (for example `actions/checkout@v4`), not pinned to commit SHAs. | Implemented not independently verified | E-16 |
| 8.4 | Security review before release | Internal review checklist of 94 items written; no item has been signed off. | Planned | E-10 |
| 8.5 | Threat modelling | docs/05, design-stage, 20 threats, not independently reviewed. | Implemented not independently verified | E-01 |
| 8.6 | Supply chain: signed images, SBOM and provenance for our artifacts | Not built. | Planned | docs/11 section 5 |
| 8.7 | Separation of environments, production data in test | No production exists. Rule: no production data in non-production. | Planned | docs/11 section 2 |
| 8.8 | AI-assisted development | Code was written with AI agents under owner direction; this is disclosed. Tests and the isolation suite are the main check. | Disclosure | E-03 |
| 8.9 | Scanner accuracy | Secrets 9/9, Dependencies 9/9 on our fixtures; AppSec precision gate now passes on vuln-next-blog (1.00, recall 0.80, 0 false positives) after the JWT rule was narrowed (docs/test-run/semgrep-jwt-narrow.md); the narrowing means module 01 no longer reports a JWT call that uses a variable bound to a literal, so that secret is covered only by module 06; the earlier overall precision 0.81 was not recomputed here; no baseline for module 13. Fixtures are small and our own. | Implemented and tested locally | E-22 |

## 9. Data handling, retention and deletion

| # | Question | Answer | Status | Evidence |
|---|---|---|---|---|
| 9.1 | What customer data do you hold? | Source archive or clone and extracted snapshot; findings with masked evidence; reports; user and org records; audit log. | Implemented and tested locally | architecture-summary.md section 6 |
| 9.2 | Retention defaults | Source 30 days, reports 90 days, editable per org. The retention sweeper exists but is not scheduled, so automatic deletion does not occur today. "Delete when audit finishes" (0 days) is not implemented. | Implemented not independently verified (policy); Planned (automatic sweep) | E-15 |
| 9.3 | On-demand deletion | Owner-only, typed project name, queued job, worker deletes objects, audit log entries. Run once on fixtures; object removal in the store was not independently confirmed. | Implemented and tested locally (partial) | E-15, E-08 |
| 9.4 | Deletion of GitHub history bundle and manifest | Not implemented. This is a privacy-critical open item. Design partners using GitHub cannot be told their history copies are deleted. ZIP-only partners are unaffected. | Planned | E-03 |
| 9.5 | Deletion from backups | No backups exist. When they do, source deletion will not remove backup copies until they expire; customer terms must say so. | Planned | E-15 |
| 9.6 | Deletion record at contract exit | Audit log records requests and completion; a formal deletion certificate is not produced. | Planned | docs/11 section 11 |
| 9.7 | Data residency | Single region, undecided. Per-org region selection is code only. | Planned | E-20 |
| 9.8 | Data location of backups, logs | Not applicable until hosting exists. | Not applicable | |
| 9.9 | Does the platform use customer data to train models? | We do not train models. The LLM gateway rejects any vendor flagged as training on API data from operator-paid tiers. No vendor is contracted yet. | Planned | E-13 |

## 10. Sub-processors and third parties

No sub-processor list has been signed off by counsel (required for G3). Candidate categories, none contracted today and none verified:

| Category | Candidate role | Data touched | Status |
|---|---|---|---|
| Cloud hosting and object storage | Not chosen | All data | Planned |
| LLM provider(s) | Only under `zdr_only` with a signed ZDR agreement, or AI off | Redacted snippets | Planned |
| GitHub | GitHub App for repository access | Repository contents the customer grants | Implemented and tested locally against a fake only |
| Email, billing, error tracking, status page hosting | Not chosen; billing is off | Contact and metadata | Planned |

Vendor terms and pricing must be re-verified on the launch day (docs/11 section 11). Flow-down terms and vendor security reviews: not done.

## 11. LLM and AI questions

| # | Question | Answer | Status | Evidence |
|---|---|---|---|---|
| 11.1 | Is customer code sent to an LLM? | Only if the operator enables AI globally and the customer organisation opts in. Default is off at both levels. For design partners we recommend AI disabled unless a ZDR agreement is in place. | Implemented not independently verified (switches); Planned (any real use) | E-13 |
| 11.2 | Which policy tiers exist? | `zdr_only` (default), `standard` (terms accepted by owner), `byok`, `self_hosted`. Design partners: `zdr_only` only. | Implemented not independently verified | E-13 |
| 11.3 | Redaction before sending | Mandatory typed-placeholder redaction, second scan, block on residual match. Heuristic: can miss unusual formats; does not detect names or addresses. | Implemented not independently verified (unit tests written; never run against a vendor) | E-13 |
| 11.4 | Can AI change findings or severity? | No by design: replies containing severity, status or verdict keys are rejected; AI output is labelled and linked to evidence. | Implemented not independently verified | E-13 |
| 11.5 | Prompt injection defence | Hardened preamble, random delimiters, no tools, strict schema. Red-team measurement not done. | Implemented not independently verified | E-13 |
| 11.6 | Are prompts and replies stored? | No prompt or reply text in metering. Optional debug retention, owner-enabled, redacted, hard maximum 7 days. | Implemented not independently verified | E-13 |
| 11.7 | AI-generated code changes | Off. Human approval, new branch only, no auto-merge, needs gate G4. | Planned | E-13 |

## 12. Product features that need your explicit opt-in

| Feature | Beta status |
|---|---|
| Executing customer builds and tests (Mode B) | Off; gate G4 not met |
| Live site scanning | Off; gate G5 not met; legal review not done |
| Writing pull requests to your repositories | Off; needs G4 and your opt-in |
| Unattended scheduled monitoring | Code only |

## 13. Items enterprises often ask for that we do not have

SOC 2 report; ISO 27001; independent penetration test report; enforced SSO and MFA tested against a real identity provider; SCIM; per-tenant keys for source code; BYOK tested with a real KMS; data residency options; SLA; 24x7 support; backup and restore evidence; signed DPA and sub-processor list; cyber insurance (UNVERIFIED, owner to confirm). These are disclosed up front with a target of Phase 7 (docs/12 section 2a); partners needing them first are out of scope for the beta.
