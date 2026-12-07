# Counsel brief (draft for the owner to hand to a lawyer)

> **PREPARATION MATERIAL ONLY. THIS IS NOT LEGAL ADVICE.** It was compiled from the project's own documents by a non-lawyer. It states what the product does and what we do not yet know. Every statement about law, licences or vendor terms is a question or a **TO VERIFY** item, not a conclusion. Nothing here should be relied on, published or put in a contract without review by qualified counsel.

Date prepared: 2026-12-02. Sources: docs/13 section 1, docs/OWNER-DECISIONS.md, docs/phase2/github-action-gate.md, phase37/INTEGRATION-PLAN.md section 4, docs/08 section 8, docs/12 section 2a.
Status of the product: pre-launch. No real customer data has been processed. Risky features are OFF by default (AI, Mode B, GitHub write, live scan, billing). Gates G3 to G6 are not met.

## 1. Product summary

A SaaS that audits software projects for security and quality. A customer uploads a ZIP or links a GitHub repository (read-only GitHub App). The platform runs deterministic scanners (secrets, dependencies, static analysis, infrastructure config, quality and architecture checks) and produces findings, a coverage-aware result and reports (HTML, JSON, CSV, PDF, SARIF). Results use five outcome states, including "not assessed". The product is designed never to say a project is "secure".

Optional, off by default and opt-in per organisation:
- **AI enrichment** (explanations, triage annotations, patch drafts) via an LLM gateway. AI cannot change severity or status.
- **Mode B**: builds and tests customer code in a sandbox (executes customer code).
- **Remediation write**: opens pull requests with approved patches on `audit/fix-*` branches.
- **Live-target scanning**: passive ZAP baseline, Lighthouse, a k6 load tool, against targets the customer attests it owns.
- **Advisory modules** (including a privacy-evidence module and compliance catalogue views), SSO, billing (Stripe hosted pages), notifications, monitoring (rescans of stored snapshots).
- **Possible future**: a GitHub Action / CLI gate. Deliberately NOT built, pending counsel (see Q1-Q4).

Go-to-market plan (docs/12 section 2a): a design-partner beta with 3-5 enterprise or regulated organisations under a written pilot agreement; `zdr_only` LLM tier or AI off; no Mode B, live scans or remediation in the beta unless a partner opts in later.

## 2. Data we process

| Category | Examples | Where it lives | Notes |
|---|---|---|---|
| Customer source code | ZIP contents, cloned repo at a pinned commit, snapshots (tar.gz per upload), optional git history bundle | Object store under `tenants/{orgId}/` | Default retention 30 days (planned); "Delete source now" exists; deletion of history bundle and manifest objects is NOT built yet; backups keep copies |
| Findings and evidence | Rule id, file, line, short evidence snippets, SBOM, reports | Database (tenant row-level security) and object store | Secret values are masked so they are not stored, logged or shown (four layers; ongoing testing) |
| Account and org data | Names, emails, password hashes, MFA secrets (encrypted), roles, SSO identity data from the customer's IdP (employee personal data) | Database | JIT SSO accounts have no terms-acceptance screen yet |
| LLM calls (optional) | Redacted code slices, finding metadata, dependency advisory text, prompts | Sent to LLM vendor via gateway | Redaction before sending; no bodies retained by default; metering rows kept; debug retention up to 7 days of redacted text (planned, to be reviewed) |
| Live-target data | Target URLs, ownership attestation, ZAP/Lighthouse/k6 results | Database | Traffic goes to systems the customer attests it controls |
| Billing | Stripe customer and subscription ids (hosted Checkout and Portal; no card data on our side) | Stripe plus our database | Plans, prices, tax, refund policy undecided |
| Notifications | Webhook payloads (ids and counts), emails | Customer URLs; email provider (undecided) | Email carries personal data |
| Operational telemetry | Logs, metrics, audit log, IP addresses | Monitoring stack (undecided) | Retention TBD |

## 3. Data flow (summary)

1. Customer uploads a ZIP or authorises the GitHub App. Ingestion runs in a no-network sandbox container (ClamAV scan, archive limits).
2. A snapshot is stored per organisation. Scan workers run scanner containers with no network, read-only, non-root; workers have no database credentials.
3. Findings are stored; reports are generated and downloaded via short-lived signed links.
4. If AI is enabled for the org: context slices are redacted, then sent through the LLM gateway to an allowed vendor under the org's policy tier (`zdr_only` default; `byok`, `self_hosted`, `standard` are the other tiers). Output is schema-validated and stored as a labelled annotation.
5. If Mode B is enabled: customer code is built and tested in a gVisor sandbox (acceptance gate G4 not met).
6. If live scanning is enabled: a runner on an operator-controlled network sends traffic to the verified target (gate G5 not met).
7. Other egress: GitHub (read, and PR write if enabled), Stripe, email provider, webhooks to customer URLs.

## 4. Roles (controller / processor): working assumption, to be confirmed

- For customer source code, findings and LLM calls made on their behalf: we act as **processor**; the customer is **controller**. Source code may contain personal data (commit authors, test data, secrets tied to people).
- For our own account administration, billing, security logging and any product analytics: we are likely a **controller** (TO CONFIRM).
- LLM vendors, cloud host, object store, email, payments, monitoring: **sub-processors**, or independent controllers for some (for example payments); TO CONFIRM per vendor.
- Customer-granted support access and SSO: roles to be mapped.

## 5. Jurisdictions (TBD)

- Our establishment and entity type: **TBD (owner)**.
- First design partners' location: **TBD**. docs/13 suggests an EU region if partners are EU-based.
- Cloud provider and region: **TBD** (not decided in any record).
- Laws potentially relevant, for counsel to scope: GDPR and UK GDPR, EU Cyber Resilience Act, EU AI Act (we have not assessed whether any role applies), CCPA/CPRA and other US state laws, computer-misuse and unauthorised-access laws in the countries of customers and targets, export controls on security tooling (not assessed). **None of this has been analysed by us.**

## 6. Questions for counsel

Please answer each in writing: yes / no / conditions, with required changes.

### A. EU Cyber Resilience Act (Regulation (EU) 2024/2847)
1. Is our pure-SaaS platform in scope? (Non-binding research hint in docs/13: a browser-only SaaS is not; TO VERIFY.)
2. Would a downloadable GitHub Action, CLI, IDE plugin or self-hosted agent be a "product with digital elements", and would our back-end then count as remote data processing? What are the manufacturer duties and dates? (docs/13 cites reporting from 2026-09-11 and main obligations from 2027-12-11; TO VERIFY.)
3. If the Action is a thin client with no scanning logic that only calls our API (docs/phase2/github-action-gate.md), does that change the answer? Would it need a vulnerability-handling process, support period, signed releases, SBOM?
4. Is the existing SARIF export (a file the customer downloads; none of our code runs on their side) outside scope?
Product impact: the Action stays unbuilt until you answer.

### B. GDPR: processor terms and DPA
5. Confirm our controller/processor characterisation in section 4, including for customer source code that contains personal data.
6. What must our customer DPA contain (Art. 28)? Review dpa-outline.md. What security measures (Art. 32) and breach-assistance wording (Art. 33; the controller's 72-hour duty) are appropriate? What notification timeline can a small early-stage operator promise?
7. International transfers: what mechanism is needed for the chosen cloud region, the LLM vendors and support access? Is a transfer impact assessment needed?
8. Data subject requests, retention and deletion: our default is 30-day source retention, backups keep copies, and history-bundle deletion is not yet built. What may we promise in the privacy policy and DPA? Do we need records of processing, an EU/UK representative or a DPO?
9. SSO and JIT accounts: IdP employee data, and accounts created for people who never accepted our terms. What notices and terms flow are required?
10. Data residency: the setting is `record_only` and not enforced. What wording avoids a residency promise we cannot keep? Key shredding with a shared key does not remove data from older backups: what must the deletion text say?

### C. Sub-processors and LLM vendors
11. Review our sub-processor list approach (subprocessor-list-template.md): notice period, objection right, how updates are communicated, which vendor categories to list.
12. LLM vendors: Anthropic and OpenAI are the configured candidates; Google Vertex AI is deliberately absent for now. Review each vendor's commercial terms, DPA and zero-data-retention (ZDR) terms (**all TO VERIFY; we hold no signed agreement**). Can we, as a processor, send customer source code to them as sub-processors? docs/08 says ZDR is a per-organisation contract with each vendor, covering only listed models: what does that mean for our contracts?
13. Our `standard` tier asks a customer to accept vendor retention terms via `STANDARD_TERMS_TEXT` (version `2026-12-v1`). Review and mark up.
14. BYOK: the customer supplies their own LLM key. Who is controller and processor for that flow, and what are the implications of the customer being the vendor's customer?
15. Debug retention (up to 7 days of redacted customer text) and the "no training on customer code" promise: what wording is safe?
16. Does the EU AI Act impose any duty on us as a provider or deployer (not assessed)?

### D. Privacy-evidence and compliance-catalogue wording
17. The privacy module and compliance catalogue (including SOC 2 criteria views) must never claim legal compliance. Review `LEGAL_REVIEW_WORDING`, the privacy page banner and the public methodology and limitations text. See claims-to-avoid-and-allowed-wording.md.
18. The licence-classification feature (permissive / copyleft) is informational and says "not legal advice". Is that wording enough to avoid reliance liability?

### E. Scanning authorisation, ToS and licences for live targets
19. Live scanning: review the ownership attestation (`G5_ACK_TEXT`), the verification method and an acceptable-use policy. Who bears liability when a customer wrongly claims ownership? What authorisation evidence should we hold? What about third-party hosting providers and shared hosting (hosting-provider notice, rate limits)? What is our exposure under unauthorised-access laws as the party sending the traffic?
20. Safe-harbour wording for dynamic and load testing. Owner rule: the passive ZAP baseline is never called a penetration test. Confirm.
21. k6 (AGPL-3.0) is run as an unmodified upstream image, as a separate process, with our script. Does network use by customers trigger AGPL section 13? Is pulling or hosting the image "conveying"? What changes if we ever patch it?
22. Hadolint (GPL-3.0) and Renovate (AGPL-3.0) are currently excluded. Under what conditions could they run as separate processes?
23. Semgrep: the CE engine is LGPL-2.1 and Semgrep-maintained rules are not usable commercially (both TO VERIFY). We use only our own rules. Confirm. Review needed before importing any community rule repo?
24. CodeQL: cannot be offered in the hosted service (TO VERIFY). Is a customer-run CodeQL with SARIF import acceptable?
25. Other components (ZAP, Lighthouse, Playwright, axe-core MPL-2.0, Chromium, base images, rustfs, Trivy): licences were not verified. Do you advise a licence audit, a third-party notices file and SBOM publication?

### F. Customer-code execution (Mode B) and remediation
26. Mode B executes customer code (build and tests) in our sandbox. What liability do we carry if the sandbox is breached, if customer code attacks third parties from our infrastructure, or if build steps fetch from registries on the customer's behalf? What terms and risk acknowledgement are needed, and should some customers be refused?
27. Remediation write: PRs with AI-drafted patches carry an approver's name in the customer's repo history. Who is responsible for AI patches? Review `WRITE_ACK_TEXT`. Does using a separate write-scoped GitHub App change anything?
28. Do export-control or sanctions concerns arise from the tooling or the customers (not assessed)?

### G. Limitation of liability and no-warranty wording
29. Draft ToS wording so that: findings are informational; tool output can contain false positives and false negatives; "no issues found in assessed scope" is not a warranty of security; the customer remains responsible for decisions. What liability cap and exclusions are enforceable and customary in the target jurisdictions? Is professional-indemnity or cyber insurance advised?
30. Do we need different terms for the pilot agreement (free or fixed-fee, best effort, no SLA, case-study rights)?
31. Incident notification, vulnerability SLA (docs suggest Critical 7 days, High 30 days; provisional) and security questionnaire answers: what may we commit to in writing?
32. What if our scan misses a vulnerability that is later exploited, or our own service leaks a report? How do we cap and insure that exposure?

### H. Marketing claims
33. Review claims-to-avoid-and-allowed-wording.md, the report limitations section and the "not a compliance certification" statement. Are there other restricted terms in the target jurisdictions (for example regulator guidance on security or AI claims)?
34. Product name: trademark and domain clearance is outside our checks. Who does it?

### I. Other contracts
35. Billing: Stripe hosted Checkout and Portal, USD assumed; tax, refund, proration, dunning and auto-renewal wording are undecided. What is required?
36. Support access: customer-granted access with consent wording (`SUPPORT_SCOPE_INFO`). Review.
37. Monitoring: repeated scans of the customer's own stored code need what authorisation wording?
38. Company set-up, insurance, and whether any registration or licence is needed to sell security assessments (not assessed).

## 7. Deliverables requested from counsel

- A memo with yes / no / conditions for each numbered question.
- Templates: Terms of Service, DPA, pilot agreement, acceptable-use policy for live scanning, privacy policy, sub-processor notice text.
- Marked-up customer-facing strings listed in section 8.
- A list of must-change items in the product docs.
- Timing: must complete before gate G3 (design-partner beta).

## 8. Customer-facing strings and artefacts for review

`STANDARD_TERMS_TEXT` (2026-12-v1); `LEGAL_REVIEW_WORDING` and the privacy page banner; `G5_ACK_TEXT`; `WRITE_ACK_TEXT`; the Mode B risk acknowledgement; `SUPPORT_SCOPE_INFO`; deletion text; the report "limitations" section; the methodology page; the status page posting rule; SOC 2 wording. These live in the codebase. The owner should extract the current text for counsel before the meeting.

## 9. Known gaps counsel should hear about (disclose honestly)

- No real LLM vendor, GitHub, Stripe, IdP, KMS, email or live-target integration has been run.
- GitHub installation-ownership proof is an open security fix (a rival could link another customer's installation id). It must be fixed before real customers.
- Clone egress control is not enforced in production yet.
- Source deletion is incomplete (history bundle, manifest objects, backups).
- External security review and sandbox escape test are pending.
- No SOC 2 report; no residency enforcement; no SLA.
