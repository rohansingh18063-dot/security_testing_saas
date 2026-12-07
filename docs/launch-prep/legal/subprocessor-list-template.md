# Sub-processor list (template: placeholders only)

> **PREPARATION MATERIAL ONLY. THIS IS NOT LEGAL ADVICE.** No vendor has been chosen unless the owner fills it in below. Nothing here describes any real vendor's terms. Every vendor term, certification, location and retention figure must be entered by the owner from the vendor's current documents and marked **TO VERIFY** until the owner and counsel have checked it. Do not publish with any placeholder left.

Last reviewed: [DATE] · Version: [N] · List owner: [NAME] · Next review: [DATE] (docs/08 asks for quarterly re-verification of LLM vendor facts)

## How to use
- One row per vendor and purpose. Add a row for every new vendor before it receives any customer data.
- "Customer data type" uses the categories in counsel-brief.md section 2.
- Mark a vendor optional where it only applies when a customer enables a feature.
- Keep a copy of each vendor's DPA and terms version in a contracts folder and reference it here.

| # | Category | Vendor legal name | Purpose | Customer data type | Feature dependency | Processing location(s) | Transfer mechanism | DPA signed (date / ref) | Retention at vendor | Certifications claimed by vendor | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Cloud host (compute, DB) | [VENDOR] | Hosting API, workers, database | All stored data | Core | [REGION] | [COUNSEL] | [ ] | [TO VERIFY] | [TO VERIFY] | [candidate / contracted] |
| 2 | Object store | [VENDOR] | Source snapshots, reports, SBOM | Source code, reports | Core | [REGION] | [COUNSEL] | [ ] | [per our retention policy] | [TO VERIFY] | [ ] |
| 3 | Key management (KMS) | [VENDOR] | Encryption keys | Key material only | Core / enterprise | [REGION] | [COUNSEL] | [ ] | n/a | [TO VERIFY] | [undecided] |
| 4 | LLM provider A | [VENDOR] | AI explanations, triage, patch drafts | Redacted code slices, finding metadata | AI only | [REGION] | [COUNSEL] | [ ] | [ZDR contract ref / TO VERIFY] | [TO VERIFY] | [ ] |
| 5 | LLM provider B | [VENDOR] | As above | As above | AI only | [REGION] | [COUNSEL] | [ ] | [TO VERIFY] | [TO VERIFY] | [ ] |
| 6 | LLM provider C (if any) | [VENDOR] | As above | As above | AI only | [REGION] | [COUNSEL] | [ ] | [TO VERIFY] | [TO VERIFY] | [ ] |
| 7 | Email delivery | [VENDOR] | Verification, notifications | Email addresses, ids and counts | Core / notifications | [REGION] | [COUNSEL] | [ ] | [TO VERIFY] | [TO VERIFY] | [undecided] |
| 8 | Payments | [VENDOR] | Billing via hosted Checkout and Portal | Billing contact, subscription ids | Billing only | [REGION] | [COUNSEL] | [ ] | [TO VERIFY] | [TO VERIFY] | [undecided] |
| 9 | Monitoring and logging | [VENDOR] | Metrics, logs, alerting | Operational telemetry (confirm no source code or secrets) | Core | [REGION] | [COUNSEL] | [ ] | [TO VERIFY] | [TO VERIFY] | [undecided] |
| 10 | Error tracking (if used) | [VENDOR] | Exception reports | Operational telemetry | Core | [REGION] | [COUNSEL] | [ ] | [TO VERIFY] | [TO VERIFY] | [optional] |
| 11 | Code hosting integration | [VENDOR, customer's own relationship; counsel to say whether we list it] | Clone repo, optional PR write | Source code | GitHub features | [per vendor] | [COUNSEL] | [TO VERIFY] | n/a | [TO VERIFY] | [classification TBD] |
| 12 | Identity provider | [customer-chosen IdP] | SSO | Employee identity attributes | SSO only | [customer] | n/a | n/a | n/a | n/a | [classification TBD] |
| 13 | Support / ticketing tool (if used) | [VENDOR] | Customer support | Contact details, ticket text | Support | [REGION] | [COUNSEL] | [ ] | [TO VERIFY] | [TO VERIFY] | [undecided] |
| 14 | Backup provider (if separate) | [VENDOR] | Backups | All stored data | Core | [REGION] | [COUNSEL] | [ ] | [backup period TBD] | [TO VERIFY] | [ ] |

## Customer-facing text to accompany the list (counsel to draft)
- Where the list is published: [URL / in-app page].
- How customers are notified of changes: [method], at least [N days] before a new sub-processor receives data [TBD].
- Objection process: [TBD].
- LLM vendors shown with the retention terms in force and the date last verified (docs/08 section 8): [per-vendor line, TO VERIFY].

## Checks before a vendor goes on the list
- [ ] DPA or equivalent signed and filed
- [ ] ZDR or retention terms verified from current vendor documents (LLM vendors)
- [ ] Free-tier or consumer plans rejected (docs/08)
- [ ] Location and transfer mechanism confirmed by counsel
- [ ] Data minimisation reviewed (what exactly is sent)
- [ ] Added to Annex III of the DPA
- [ ] Breach-notification contact recorded
