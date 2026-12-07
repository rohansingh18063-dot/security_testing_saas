# DPA clause outline (not a signed-ready contract)

> **PREPARATION MATERIAL ONLY. THIS IS NOT LEGAL ADVICE AND NOT A CONTRACT.** This is a checklist of clauses a processor agreement commonly covers (with GDPR Art. 28 in mind), filled with product facts. Counsel must draft, adapt and confirm every clause. Bracketed items are placeholders or **TO VERIFY**. Jurisdiction and our entity are TBD.

## Parties and structure
1. Parties: Customer (controller) and [OUR LEGAL ENTITY] (processor). [TBD]
2. Relationship to the main agreement; order of precedence; term.
3. Definitions: personal data, processing, sub-processor, personal data breach, applicable data protection law [counsel to list laws; TBD].
4. Annex references: Annex I (processing details), Annex II (security measures), Annex III (sub-processors), Annex IV (transfers, if needed).

## Core Art. 28 terms (counsel to draft)
5. Subject matter, duration, nature and purpose: security and quality audits of customer-submitted source code and related data; optional AI enrichment, sandbox build and test, live-target checks, notifications, billing.
6. Types of personal data: account and contact data, SSO identity attributes, personal data incidentally present in source code or findings (author names and emails in history, test data, secrets tied to individuals) [confirm list].
7. Categories of data subjects: customer employees and contractors, developers whose data appears in repositories, [others].
8. Processing only on documented instructions. The agreement plus customer configuration (feature opt-ins, LLM policy tier) is the instruction set. Duty to tell the customer if an instruction seems unlawful.
9. Confidentiality of personnel with access; access limited to need (support access only when the customer grants it; see `SUPPORT_SCOPE_INFO`).
10. Security measures (Art. 32): reference Annex II. Candidate facts from the docs, each to be verified as live at signing: tenant isolation by row-level security, per-tenant object-store prefixes, ingestion and scanners in isolated containers without network, secret masking, hashed sessions and Argon2id, TOTP MFA, encryption at rest [TO VERIFY at deploy], envelope encryption and BYOK [planned], short-lived signed links, audit log. Do not list a control that is not live.
11. Sub-processors: general written authorisation with the list in Annex III; notice period [N days, TBD]; right to object and its consequences; flow-down of equivalent obligations; processor remains liable for its sub-processors.
12. Assistance with data subject requests (access, deletion, etc.): process and timeline [TBD].
13. Assistance with security, breach notification, impact assessments and prior consultation (Arts. 32-36).
14. Personal data breach: notify the customer without undue delay and within [N hours, TBD; counsel to advise what is achievable]; content of the notice; cooperation. Note the controller's own duty under Art. 33 (TO VERIFY wording).
15. Return and deletion at end of services: customer export; deletion within [N days]; default source retention [30 days, planned]; state plainly that backups retain copies for [period TBD] and the status of history-bundle and manifest deletion [as built at signing]. Do not promise instant erasure or residency.
16. Audits and information: documentation on request; audits by the customer or an auditor (frequency, notice, confidentiality, cost); alternative evidence (external review summary, pen-test summary; a SOC 2 report does not exist today).
17. International transfers: processing location [region TBD]; transfer mechanism [counsel]; sub-processors outside the region; handling of government access requests.
18. Liability and indemnity: governed by the main agreement; counsel to decide whether DPA liability sits inside or outside the cap.
19. Term, termination, survival.
20. Governing law and forum [TBD].

## Product-specific clauses to consider
21. **AI processing**: LLM vendors only as listed; no use of customer code for training or evaluation without opt-in; policy tiers (`zdr_only` default, `byok`, `self_hosted`, `standard` with explicit acceptance of vendor retention terms and `STANDARD_TERMS_TEXT`); redaction before sending is a best-effort control, not a guarantee; debug retention up to 7 days of redacted text [if enabled; TBD].
22. **Mode B**: customer code is executed; the customer is responsible for what the code does; the sandbox is described but not warranted as escape-proof.
23. **Live-target scanning**: customer attests ownership and authority; customer is responsible for third-party hosting consents; the acceptable-use policy applies.
24. **Remediation write**: customer approves the exact diff; customer is responsible for merging.
25. **BYOK and customer-controlled IdP data**: roles of the parties.
26. **Support access**: only on customer grant, time-limited, logged.
27. **Residency**: state the actual setting; no promise while enforcement is `record_only`.
28. **Customer-chosen destinations**: webhook URLs and email recipients are the customer's choice and responsibility.

## Annex outlines (fill-in)
- Annex I: table of processing operations, data categories, data subjects, frequency, retention, location.
- Annex II: security measures list (verified at signing only).
- Annex III: sub-processors (see subprocessor-list-template.md).
- Annex IV: transfers [if applicable].

## Left open for counsel
- Whether a separate controller section is needed for our own account and billing data.
- Which breach-notice window is realistic for a small operator.
- Whether to accept the customer's DPA paper when a large enterprise insists.
- Whether sub-processor changes need prior notice or after-the-fact notice.
