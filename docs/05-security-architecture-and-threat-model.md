# Document 05 — Security Architecture and Threat Model

Status: DRAFT · Date: 2026-11-30 · Depends on: Doc 02 §8, Doc 04
This platform stores and analyzes other companies' source code and may run their code. Compromise of it is a supply-chain-scale incident. This document is a design-stage threat model; it must be reviewed by an independent security engineer and re-validated by penetration testing before launch. It does not claim completeness.

## 1. Assets and security objectives

| Asset | C | I | A | Notes |
|---|---|---|---|---|
| Customer source code & snapshots | ● | ● | ○ | Crown jewels |
| GitHub App private key / installation tokens | ● | ● | ○ | Write scope only for PR branches |
| LLM provider keys, KMS keys | ● | ● | ○ | |
| Findings, reports, secrets evidence | ● | ● | ○ | Findings reveal exploitable weaknesses |
| Customer credentials/sessions/MFA | ● | ● | ○ | |
| Scan results integrity | ○ | ● | ○ | Customers rely on them |
| Platform availability | ○ | ○ | ● | |

## 2. Adversaries

1. Malicious tenant (uploads hostile archive/repo, tries escaping sandbox or reading others' data).
2. Malicious repo content author (prompt injection, scanner exploits) targeting a legitimate tenant.
3. External attacker (web app, API, credential stuffing, OAuth/App abuse).
4. Abuser using live-scan features to attack third parties.
5. Compromised dependency/scanner image (supply chain).
6. Insider / compromised admin.
7. LLM provider-side exposure (retention, training, breach).

## 3. Threat model (STRIDE-oriented, by boundary)

| ID | Threat | Boundary | Impact | Controls (MUST unless noted) | Residual / test |
|---|---|---|---|---|---|
| T01 | Zip bomb / decompression DoS | Z0→Z2 | DoS | Size/ratio/file-count/depth limits; streaming extraction with byte budget; time limits; resource-limited ingestion sandbox | ZIP-security test suite |
| T02 | Path traversal/symlink/hardlink in archive writes outside workspace | Z2 | Host compromise | Reject `..`, absolute paths, symlinks outside root, device files; extract into empty tmpfs-backed dir; chroot-style mount; no privileged user | Fuzz + known-exploit corpus |
| T03 | Malware in upload | Z2 | Worker/customer harm | AV scan, quarantine, never executed in Z1 | EICAR test |
| T04 | Scanner exploitation via crafted source (parser bugs, regex DoS) | Z3 | Worker compromise | Scanners non-root, read-only FS, seccomp/gVisor-class sandbox, no egress, CPU/mem/time limits, ephemeral, no credentials in env | Chaos/fuzz tests; escape pen-test |
| T05 | Build/test execution of malicious code (Mode B) | Z4 | Escape, exfil, crypto-mining | microVM isolation, no egress, no secrets, wall-clock + CPU caps, disabled by default until sandbox pen-tested ⚠ | Gate: independent pen-test before enabling |
| T06 | Cross-tenant data access (IDOR, SQL, cache, storage prefix) | Z1 | Catastrophic | Postgres RLS on `org_id`; authz middleware tests; per-tenant object prefixes + policy; namespaced cache keys; signed URLs; automated cross-tenant test suite in CI | Continuous tenant-isolation tests |
| T07 | Prompt injection in repo content steering AI (exfiltrate secrets, falsify results, mislead fixes) | LLM Gw | Integrity/leak | Content delimited as data; **no tools/network for analysis calls**; secrets redacted pre-call; schema-validated output; AI cannot set severity or mark verified; patches only via diff review + deterministic verification; injection attempts logged | Red-team corpus tests |
| T08 | Malicious AI-generated patch (backdoor, dependency swap) | Remediation | Customer compromise | Human approval required; diff displayed; patch scanned by same scanners; new dependencies flagged for manual approval; PR only to new branch; no auto-merge | Review gate tests |
| T09 | Source/secrets leaked to LLM vendor | Gw→LLM | Confidentiality | Per-tenant data-policy flag (`zdr_only|byok|self_hosted|standard`), approved model allowlist per policy, redaction, minimal context, no free/consumer tiers, vendor list disclosed | Policy-gate unit tests; periodic vendor-terms review |
| T10 | GitHub App key/token theft or over-scope | Z1 | Access to many repos | Read-only default; write permission requested only when remediation enabled; installation tokens short-lived and fetched just-in-time by control plane (workers never hold app key); key in KMS/HSM-backed store; rotation | Token-scope tests |
| T11 | Web vulns on our app (XSS, CSRF, SSRF, injection) | Z0→Z1 | Account takeover | Framework protections, strict CSP, CSRF tokens/SameSite, input validation, output encoding, SSRF-safe URL fetcher (egress allowlist), dependency scanning, WAF | We audit ourselves with this product + external pen-test |
| T12 | Account takeover / credential stuffing | Z0→Z1 | Data loss | Argon2id, MFA (TOTP available from Phase 1; org-enforced MFA in Phase 7 per Doc 12), breached-password check, rate limits, session rotation, device/session management, audit log | — |
| T13 | Live-scan abuse (attacking third parties, DDoS via k6) | Z5 | Legal/reputation | Domain-ownership verification (DNS TXT/file), authorization attestation, per-plan hard caps, private-IP/metadata-range blocking (SSRF), egress only to verified host, rate limits, kill switch, audit trail | Abuse-case tests |
| T14 | Secrets evidence leakage (reports, logs, LLM) | All | Confidentiality | Masked evidence only; encrypt at rest; log scrubbing; report redaction tests | Report-accuracy + redaction tests |
| T15 | Compromised scanner image / dependency | CI/CD | Platform-wide | Pinned digests, signed images, SBOM, provenance (SLSA-aligned), own dependency scanning, minimal base images, update review | Supply-chain audit |
| T16 | Result tampering (workers returning fake "passed") | Z3→Z1 | Integrity | Per-job signed tokens; result schema validation; scanner exit code + expected-artifact checks; absence of results ⇒ `error` not `passed` | Fault-injection tests |
| T17 | Insider access to customer code | Z1 | Confidentiality | No standing production access; JIT access with approval + audit; encryption with per-tenant keys (P1) ; support access requires customer consent | Access review |
| T18 | Retention/deletion failure | Storage | Privacy | Lifecycle rules, deletion jobs with verification record, backup expiry aligned to policy | Deletion tests |
| T19 | DoS via scan abuse (cost) | Z1 | Cost/availability | Quotas, per-tenant concurrency, budget caps, queue fairness | Load tests |
| T20 | License/legal exposure from embedded tools | Process | Legal | Process isolation of copyleft tools, own rules, counsel review (Doc 01 §3) | Legal sign-off ⚠ |

## 4. Security architecture controls

### 4.1 Identity and access
Argon2id; TOTP/WebAuthn MFA; OIDC SSO (P1); server-side RBAC with deny-by-default; resource-level checks (`org_id` + role + resource ownership) in a single policy layer; short-lived sessions, refresh rotation, revocation; admin actions require step-up auth; service-to-service auth via short-lived signed job tokens (mTLS between services ⚠ P1).

### 4.2 Data protection
TLS 1.2+ everywhere (1.3 preferred), HSTS; encryption at rest (DB, object storage); envelope encryption with KMS; per-tenant keys for source snapshots (P1); secrets only in secret manager; evidence masked; logs scrubbed; backups encrypted and restore-tested (we obey the standard we audit).

### 4.3 Sandboxing requirements (workers)
Non-root, user namespaces, seccomp default-deny allowlist, read-only root FS, tmpfs workspace, dropped capabilities, no host mounts, no metadata-service access, no network (Z3/Z4) or allowlisted target only (Z5), CPU/mem/pids/disk/time quotas, ephemeral instances destroyed after job, no reuse across tenants. Stronger isolation (microVM / user-space kernel) for Z4.

### 4.4 AI-specific controls
See T07–T09. Additionally: system prompts versioned; outputs schema-validated and size-limited; no LLM output executed or rendered unescaped; evaluation harness with prompt-injection corpus in CI; per-tenant spend caps; provider fallback honours data policy (never falls back to a weaker-policy provider).

### 4.5 Application security (our own platform)
Strict CSP, security headers, CSRF protection, input validation at API boundary (schema), parameterized queries, SSRF-safe outbound client, rate limiting per IP/user/org, secure file-handling for uploads, dependency scanning and SAST on every PR (we run our own platform on itself), mandatory code review, secret scanning pre-commit and in CI.

### 4.6 Logging, monitoring, audit
Immutable audit log (auth events, permission changes, repo access, remediation approvals, data export/deletion, support access); security alerts (anomalous cross-tenant query denials, sandbox policy violations, spike in failures); correlation IDs; log retention per policy.

### 4.7 Incident response (outline)
Severity levels, on-call, containment playbooks (rotate GitHub App key, revoke installations, disable worker pools, rotate KMS keys, kill-switch for live scans and AI remediation), customer notification templates and legal timelines ⚠ (jurisdiction review), post-incident review. Tabletop exercise before launch.

### 4.8 Compliance posture
Design to enable SOC 2 (security, confidentiality) and ISO 27001 later; GDPR roles (we are processor for customer code/personal data in it), DPA, sub-processor list (cloud, LLM vendors), data-residency options. EU Cyber Resilience Act applicability to us/customers **unconfirmed** (Doc 01 §7) — legal review. No claim of certification until audited.

## 5. Security requirements → verification

| Req | Verification |
|---|---|
| Tenant isolation | Automated cross-tenant matrix tests (API, DB, storage, queue, cache) run in CI; annual external pen-test |
| ZIP safety | Malicious-archive corpus (bombs, traversal, symlink, nested) |
| Sandbox | Independent escape testing before enabling Z4; ongoing seccomp-violation monitoring |
| No secrets to LLM | Redaction unit tests with seeded secrets; egress capture test confirming placeholders only |
| AI injection resilience | Injection corpus; measure that outputs never alter severity/status |
| Live-scan abuse | Tests: unverified domain rejected; RFC1918/link-local/metadata targets rejected; caps enforced |
| Token scope | Tests assert read-only default; write only on remediation-enabled repos |
| Deletion | Delete → verify absence in DB, object store, caches; backup expiry documented |

## 6. Residual risks and honest limits

- Sandbox escapes cannot be fully excluded; mitigated by defense in depth, isolation tiers and gating Mode B.
- Scanners and AI have false negatives; the product never claims complete detection.
- Sending code to third-party LLMs is inherently a risk; mitigated by policy tiers, not eliminated.
- This model is design-stage and unreviewed by an independent party.

## 7. Open items

1. Independent review of this threat model.
2. Select sandbox technology and run escape testing (Doc 04 ⚠).
3. Decide per-tenant keys at MVP vs P1.
4. Legal: incident-notification duties, DPA, CRA, license terms.
5. Decide MFA enforcement policy for orgs.
