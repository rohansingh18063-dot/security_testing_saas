# Owner decisions sheet

Date: 2026-12-01. For: the solo builder. Written from docs/decisions/ (D-2026-05 to D-2026-32, Part 5 adds D-2026-33 to D-2026-45) and docs/HANDOFF.md.

How to use this:
- All 28 records (41 with Part 5) say "Proposed - owner to confirm". I did NOT change any status. You change the status yourself in each file when you decide.
- "Accept" = I think the choice is fine as written. "Accept + verify" = fine, but one thing is not yet proven by a real run. "Outside input" = do not finalise alone.
- I am not a lawyer. Anything about law, licences or customer promises needs a real lawyer.

---

## Part 1. Decisions waiting that are NOT in a record

| # | Decision | My recommendation | Why (short) | Risk if wrong |
|---|---|---|---|---|
| 1 | Product name | Pick one now. Then check domain, trademark and app-store clashes before any public page. Trademark check = outside input. | Name appears in reports, GitHub App name, legal docs. Changing later touches many files. | Forced rename after launch, or a trademark claim. |
| 2 | MVP languages | JS/TS first, Python second (as already planned). | All rules, fixtures, quality and architecture modules are built for these. Other languages get only line counts (D-2026-28). | If you promise more languages, users get "not assessed" and lose trust. |
| 3 | Alpha hosting | Not decided in any record. Suggest: one small VM with Docker for the alpha, workers on a separate VM from the API (D-2026-08 says so), `/v1/internal/*` blocked at the proxy, Postgres and object store not public. Pick provider and region yourself. | Docker socket = root on host, so worker must be isolated. Region matters for customer data (legal). | Open internal endpoints or worker next to API = real security hole. |
| 4 | JWT rule narrowing outcome | File docs/test-run/semgrep-jwt-narrow.md does NOT exist yet, so no outcome to read. What is known (docs/test-run/semgrep-dedupe-baseline.md): rule `js-jwt-hardcoded-secret` fires on the `jwt.sign` / `jwt.verify` lines of vuln-next-blog, but ground truth lists only the literal line (module 06). That is the only reason AppSec fails precision (0.67). Recommend: narrow the rule so it does not double-report what module 06 already finds (route hard-coded secrets, CWE-798, to module 06), then re-run the accuracy script. Do not just edit the ground truth to pass the gate. | Honest precision matters more than a green gate. Duplicate reports annoy users. | Narrowing too much can miss real JWT misuse (for example secret in `config.jwtSecret` already is not caught). |
| 5 | GitHub installation-ownership proof | Must fix before any real customer. Use OAuth-on-install (check `GET /user/installations`) plus a GLOBAL unique index on `installation_id`. Also stop the webhook from looping over every linked org. | Today a rival who knows an installation_id and links it first can read the victim's repos (D-2026-27, open decision 1). | Cross-customer source code leak. Worst-case bug in the project. |
| 6 | Clone-container egress | Production rule: clone container may reach github.com:443 only and must block 169.254.169.254 (cloud metadata). Needs real host or cloud firewall; Docker Desktop cannot enforce it. Also restrict docker daemon access (token shows in `docker inspect`). | A clone is hostile input; without egress control it can call out or steal cloud credentials. | Cloud credential theft or data exfiltration from the clone step. |
| 7 | CRA question (EU Cyber Resilience Act) | Keep the GitHub Action / CLI gate NOT built until a lawyer answers (Doc 13 section 1 Q7). SARIF download is fine meanwhile. | Research hint: browser-only SaaS likely out of scope, but a CLI or CI action may count as a product and pull the back-end in. Hint only, not legal advice. | Legal duties (security updates, reporting) you did not plan for. |
| 8 | Smaller items from HANDOFF | (a) Confirm rustfs (D-2026-32) and pin its image digest. (b) Pin base image digests. (c) Choose Node 20 / 22 / 24 for the target. | Floating tags change under you. | Surprise breakage or a swapped image. |

---

## Part 2. Safe to accept now (7)

Backed by tests or runs that already passed, or by a plain honesty rule with low risk.

| Record | What it decides | Rec | Why | Risk if accepted wrongly |
|---|---|---|---|---|
| D-2026-05 DB access and RLS | Plain SQL (no ORM). Postgres row-level security isolates tenants. Pre-login goes through 5 locked-down functions. | Accept | Tenant isolation tests passed 955/955; second lock even if app code forgets a WHERE. | A missed policy on a new table leaks data across tenants. Keep the rule: every new tenant table needs RLS plus a test row. |
| D-2026-07 Shared package build | `@audit/shared` is built with tsup into ESM+CJS; API stays CommonJS. | Accept | Install, build and typecheck all passed in the first run. | Only dev friction (build order, double-load). Low. |
| D-2026-11 Audit orchestration | API owns state; workers have no DB access and use short signed tokens; fixed state machines. | Accept | Limits damage if a scanner worker is compromised; audit worker tests passed. | Wrong timeouts or retries only cost time. Token secret must be long and random. |
| D-2026-12 Plan engine and honesty | Server computes "will run / will NOT run and why"; unbuilt modules show "not assessed", never green. | Accept | This is the product's core honesty rule. | Almost none. Weakening it later would mislead users. |
| D-2026-15 No git history for ZIP | ZIP uploads cannot check history; shown as "not assessed". | Accept | True and simple. GitHub source (D-2026-27) can cover it later. | Users may expect history coverage; wording must stay clear. |
| D-2026-18 Lockfile requirement | Dependencies are assessed only from lockfiles; no lockfile = "not assessed", never guessed. | Accept | Accurate and safe; dependency accuracy was 9/9. | Some users will see "not assessed" and be annoyed. Better than false comfort. |
| D-2026-22 Coverage and scores | Five outcomes; score hidden below 80% coverage; never says "secure". | Accept | Matches the honesty rule; implemented and tested. | The 80% threshold and weights are judgement. Tune later. |

---

## Part 3. Accept, but verify later (16)

Fine as a direction. One named thing is not proven yet.

| Record | What it decides | Rec | Why | Risk if accepted wrongly |
|---|---|---|---|---|
| D-2026-06 Auth, sessions, CSRF | Opaque server sessions (hashed in DB), Argon2id, double-submit CSRF, generic login errors. | Accept + verify | Sound design. Argon2 numbers were quoted from memory; no timing run; cookies across ports not browser-tested. | Weak hash settings or cookie issues. Signup still reveals if an email exists (known, accepted for alpha). Measure Argon2 on the real VM. |
| D-2026-09 Ingest limits | Zip 100 MiB, 500 MiB unpacked, 20000 files, ratio 100, etc. | Accept + verify | Reasonable starting values, but marked provisional and not measured on real uploads. | Real repos get rejected, or limits too loose. Calibrate with design-partner uploads. |
| D-2026-10 Snapshots and storage | One tar.gz per accepted upload under `tenants/{orgId}/`; raw zip kept for now. | Accept + verify | Good isolation by key prefix. Privacy-critical gap: deleting the history bundle and manifest objects with "Delete source" is NOT built. | Customer source stays after they asked to delete it. Build that deletion before real customers. |
| D-2026-13 Live progress (SSE) | Events saved in DB first, Redis only wakes readers; replay and polling fallback. | Accept + verify | Design is robust. Not run in a real browser or through a proxy. | Progress page freezes behind some proxies. Fallback polling reduces the damage. |
| D-2026-14 Secret masking | Four layers so a secret value is never stored, logged or shown. | Accept + verify | Core promise; e2e found no fixture secret in any response. Gitleaks finds only 4 of 9 in an earlier note, later accuracy reached 9/9; keep re-testing with new secret types. | A leaked secret value in logs would be a trust-killer. Keep adding tests. |
| D-2026-16 Scanner container framework | One locked-down container per scan: no network, read-only, non-root, limits. | Accept + verify | Worked in the first run. Images use tags, not digests; Windows file permissions differ from Linux; no Linux run yet. | Tag swapped under you, or permission surprise on Linux. Pin digests and run once on Linux. |
| D-2026-17 Offline vuln database | Trivy DB downloaded outside, mounted read-only; freshness shown (3 / 7 day rule). | Accept + verify | DB download worked. Freshness date fields were guessed. | A stale DB looks fresh. Check the date shows on a real scan. |
| D-2026-19 SBOM and artifacts | CycloneDX SBOM from Trivy; API recomputes the storage key, never trusts the worker. | Accept + verify | Key recompute blocks cross-tenant file serving. SBOM format validated in a run. | Low. Only the SBOM shape on odd projects. |
| D-2026-21 Findings engine | Fingerprint without line numbers; severity rubric; lifecycle needs a reason. | Accept + verify | Good design; tests passed. Real-world de-dupe on repeated scans not yet seen. | Duplicates or wrongly merged findings. Check on a second scan of the same project. |
| D-2026-23 Reports and signed links | HTML/JSON/CSV from one manifest; 5-minute signed download links; required "limitations" section. | Accept + verify | E2E report download worked. Real browser and security review still pending. | Link or HTML escaping bug. Cover in the external review. |
| D-2026-25 MFA and idle timeout | TOTP built with node crypto, AES-256-GCM at rest, 30-min idle expiry. | Accept + verify | Tests passed. No key versioning: rotating the key forces everyone to re-enrol. | Lost or leaked MFA key = all MFA broken or exposed. Store the key safely; plan rotation. |
| D-2026-26 AppSec and Infra modules | Own Semgrep rules only; Trivy config for infra; no Hadolint (GPL). | Accept + verify | No third-party rule licence problem. AppSec fails its accuracy gate (precision 0.67) and infra has no baseline. | Overstated accuracy. Fix the adapter first (see Part 1 item 4). Hadolint stays out until a lawyer agrees. |
| D-2026-28 Quality and architecture | Modules 09 and 10 for JS/TS only; diagrams as text, sanitised. | Accept + verify | Hostile text is escaped. Tool versions and flags were from memory, Mermaid CSP not browser-tested. | Broken diagram or XSS via repo names. Browser pass needed. |
| D-2026-29 API and DB static analysis | Routes and schema found by static rules; auth detection is a labelled heuristic. | Accept + verify | Honest wording ("none detected", "not assessed"). Rules only partly proven. | False "no auth" flags on real apps. Check on real projects. |
| D-2026-30 Suppressions, baseline, standards, incremental | Append-only suppressions with reasons and expiry; baseline; OWASP views; incremental scans OFF by default. | Accept + verify | Audit trail is kept. Some queries were untested reviewer fixes. | A wrong suppression hides a real bug. Keep incremental off until it matches a full scan. |
| D-2026-32 rustfs local object store | rustfs replaces MinIO locally (MinIO images could not be pulled). | Accept + verify | Worked end to end locally. Uses `:latest`; licence and S3 feature coverage not reviewed. | Local-only. Pin the digest; production store is a separate choice. |

---

## Part 4. Needs outside input (5)

Do not finalise these alone.

| Record | What it decides | Rec | Why | Risk if accepted wrongly |
|---|---|---|---|---|
| D-2026-08 Ingestion pipeline | ZIP parsed only in a no-network container; worker has no DB credentials; ClamAV scan. | Accept the design, needs security review | Hostile-ZIP corpus passed 56/56, but the worker holds the Docker socket (root on host). The record itself says run it on its own VM and review before launch. | Host takeover if a sandbox escape exists. Get the external security review (docs/external-review-brief.md). |
| D-2026-20 Licence classification | Licences sorted into permissive / copyleft etc.; informational only, "not legal advice". | Accept, needs legal wording check | Design avoids legal claims. The wording shown to customers should be checked. | Customers read it as legal advice, or a wrong label causes a bad decision. |
| D-2026-24 Source retention and delete | 30-day default source retention; "Delete source now" with typed confirmation; only source objects removed. | Change before real customers, needs legal input | Deletion worker was never run, history bundle deletion is not built, and backups keep copies. Customer-facing promises need legal review. | Promising deletion you cannot fully deliver (privacy law exposure). |
| D-2026-27 GitHub App integration | Read-only GitHub App, clone in a container, pinned commit, webhooks, history scan. | Do not accept for production yet | Never run against a real GitHub App. Open blockers: installation ownership proof and clone egress policy (Part 1 items 5 and 6). | Cross-customer repo leak. Fine for local testing only. |
| D-2026-31 SARIF export and CI gate | SARIF export built; the GitHub Action gate is NOT built. | Accept SARIF; hold the Action for counsel | EU CRA answer is open (Part 1 item 7). SARIF was never uploaded to GitHub code scanning. | Building the Action early could create legal duties. |

---

## Part 5. Phase 3-7 records (D-2026-33 to D-2026-45, added 2026-12-02)

Thirteen new records, all "Proposed - owner to confirm". They describe code that was staged, merged into the repo and tested for the first time in the Phase 3-7 merge (first results: docs/test-run/phase37-*.md). Nothing here has run against a real LLM vendor, GitHub, Stripe, IdP, KMS, email provider or live target, and every risky feature is OFF by default (FEATURE_AI_ENABLED, FEATURE_MODE_B_ENABLED, FEATURE_REMEDIATION_WRITE_ENABLED, FEATURE_LIVE_SCAN_ENABLED, FEATURE_BILLING_ENABLED). Gates G3 to G6 (phase37/INTEGRATION-PLAN.md section 3) are all NOT MET. I did not change any status. Because of that, no Phase 3-7 record is in the "safe to accept now" group: the honesty rules inside them are fine, but none has been proven by a real run.

### Part 5a. Safe to accept now (0)

None. See the note above.

### Part 5b. Accept, but verify later (5)

| Record | What it decides | Rec | Why | Risk if accepted wrongly |
|---|---|---|---|---|
| D-2026-34 AI triage and annotations | AI output is a labelled annotation; it can never change finding severity or status or a check outcome. Hostile-input defences and a 63-case corpus. | Accept + verify | The invariant is the right rule and has tests written for it. Per-org opt-in checkbox in the web is still missing (C12). | AI text trusted too much, or the UI shows AI as on when the org is off. Add the opt-in control before any org turns AI on. |
| D-2026-35 T2 modules 02, 11, 19, 20, 12 | Deterministic Semgrep rule packs; unsupported languages shown as not assessed; Java/Go only through the breadth runner. | Accept + verify | Honest wording. The rules were never parsed by Semgrep before the merge stage. | False findings or a rule leaking into module 01. Run scripts/test-semgrep-rules.* and fix, never loosen. |
| D-2026-37 Remediation and approvals | Template-based patches, approval of the exact diff, verification on a copy that never changes finding status. | Accept + verify | Good safety shape. Role `admin` does not exist in the live data yet, so only owners can approve; template rule ids are guesses. | A patch applied without a real approval, or a 'verified' label without evidence. Keep both rules in tests. |
| D-2026-40 Advisory modules and readiness policy | Human evidence is append-only; advisory modules never 'pass' without evidence; readiness is never 'ready' with a failed or unassessed mandatory check. | Accept + verify | Same honesty rule as D-2026-12. Regex vocabularies are unverified. | A false 'ready'. Keep the policy floor and the worse-of rule in the web. |
| D-2026-41 PDF reports | Plain text PDF from the same manifest as the other formats; signed short-lived links. | Accept + verify | Low risk. Width table from memory, no visual check yet. | Wrapped or clipped text. Do one visual check of page 1. |

### Part 5c. Needs outside input (8)

Do not finalise these alone.

| Record | What it decides | Rec | Why | Risk if accepted wrongly |
|---|---|---|---|---|
| D-2026-33 AI gateway and policy tiers | One gateway for all models; default tier zdr_only; flag plus per-org opt-in; budgets; redaction. | Accept the design, needs lawyer and vendor contracts | Needs DPA and zero-data-retention terms per vendor and counsel review of STANDARD_TERMS_TEXT before G3. The real HTTP client is not wired. | Customer code sent to a vendor without a contract. Keep the flag off until G3. |
| D-2026-36 Mode B sandbox and gate G4 | Customer code runs only in a gVisor sandbox, only when flag, G4 report ref, org opt-in and acknowledgement all hold. | Do not accept for production yet | Needs hosting choice, an independent escape test and legal wording. Never run outside our own fixtures on this machine. | Host takeover through a sandbox escape. |
| D-2026-38 GitHub write scope | Opt-in, off-by-default PR delivery of approved patches to `audit/fix-*` branches only. | Change before real customers (separate write App) | Open choice: separate write App vs raised permissions. API shapes unverified on a test repo. | Write access on read-only installs, or a wrong push. |
| D-2026-39 Live-target tier and gate G5 | Verified targets only, passive ZAP, caps, kill switch, flag off by default. | Do not accept for production yet | Needs counsel (k6 AGPL, ownership attestation), an operator egress network and a fix for the missing owner-role check on the live target endpoint. | Traffic to third-party systems; legal exposure. |
| D-2026-42 SSO and RBAC | Per-org OIDC, MFA policy, custom roles, `admin` role, last-owner protection. | Accept the design, needs security and privacy review | IdP data is personal data; JIT accounts have no terms screen; no break-glass for lock-out; login pages missing. | Lock-out of an org, or accounts without accepted terms. |
| D-2026-43 Keys, BYOK and residency | Envelope encryption, write-only BYOK keys, residency `record_only`. | Needs outside input | KMS vendor and shared vs per-tenant KEK undecided; never promise residency yet. | Wrong residency or shredding promise. |
| D-2026-44 Billing, notifications and monitoring | Billing off by default via Stripe Hosted pages; webhooks send ids and counts; monitoring rescans stored snapshots only. | Needs outside input | Plans, prices, tax and refund policy, Stripe DPA and email provider are undecided. | Wrong charges or personal data to the wrong place. |
| D-2026-45 Compliance, public pages and support access | Operator-only compliance tables, no compliance claims, customer-granted support access. | Accept the design, needs lawyer and auditor | `USING (true)` RLS exception on five global tables; no customer compliance API; wording must never say compliant or certified. | A 'compliant' impression, or support access without clear consent. |

Open decisions that belong to you (not covered by a record's status): whether to add the `admin` role and let admins approve or verify (live has only owner and member); whether the re-scan-only verify may run without the Mode B gate (current stance: stay strict); the owner-role check on `PUT live-results/audits/:id/target` (fix before relying on live targets); the other open questions are listed inside each record.

---

## Suggested order for you
1. Quick wins: accept Part 2 (7 records) by editing their status lines yourself.
2. Pick product name and MVP languages (Part 1, items 1 and 2).
3. Fix AppSec adapter and JWT rule overlap, re-run accuracy (Part 1 item 4).
4. Build deletion of history bundle and manifest objects (D-2026-10, D-2026-24).
5. Real browser pass and a Linux run (closes most "verify later" items).
6. Before real customers: installation-ownership fix, egress rules, legal review, external security review.
