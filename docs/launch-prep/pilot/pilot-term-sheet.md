# Design-partner pilot: term sheet outline (for counsel)

Status: DRAFT, 2026-12-02. Not an agreement and not legal advice. The founder is not a lawyer. Counsel turns this outline into the pilot agreement, DPA and sub-processor list.
Source rules: docs/12 section 2a (owner decision 2026-11-30), docs/OWNER-DECISIONS.md, docs/phase1-acceptance.md, docs/phase2-acceptance.md.
Marking: items tagged **[ASSUMPTION]** are proposals for the founder and counsel to confirm. Items tagged **[COUNSEL]** need a legal answer. `<PRODUCT NAME>` and `<COMPANY>` are placeholders (the product name is not yet chosen, OWNER-DECISIONS Part 1 item 1).

## 0. Precondition: do not sign anyone before gate G3 is met
Gate G3 (docs/12 section 3) requires: Phases 1 to 3 complete, DPA and sub-processor list signed off by counsel, a security questionnaire pack, and an independent review of ingestion and isolation closed. As of 2026-12-01 Phase 2 acceptance is "NOT met" (phase2-acceptance.md), Phase 1 is partly met (phase1-acceptance.md), and the Phase 3 to 7 code is merged but has never run against a real vendor. Conversations and a non-binding letter of intent may start earlier. **Real customer code must not be uploaded until G3 is recorded as met.**

Also required before any real customer (OWNER-DECISIONS Parts 1, 3, 4):
- GitHub installation-ownership proof (a rival must not be able to link someone else's installation).
- Clone-step egress control on a real host (github.com:443 only, cloud metadata blocked).
- Deletion of the history bundle and manifest objects together with "Delete source" (D-2026-10, D-2026-24) built and run once.
- External security review of the ingestion worker (docs/external-review-brief.md).

## 1. Parties and purpose
- Provider: `<COMPANY>` (solo founder; legal entity **[ASSUMPTION]**, to be confirmed).
- Partner: an enterprise or regulated organisation, named in the agreement.
- Purpose: a time-limited evaluation of a code-audit product, with structured feedback that improves detection accuracy. It is a pilot, not a production service.

## 2. Programme shape
| Term | Proposal |
|---|---|
| Number of partners | 3 to 5 in total (docs/12 section 2a). Suggest starting with 1 or 2, because support is one person. |
| Access | Invitation only. No self-serve signup, no public pricing page, no public trial. |
| Duration | **[ASSUMPTION]** 90 days, extendable by written agreement. |
| Fees | **[ASSUMPTION]** free during the pilot (billing is off by default, D-2026-44). Any later price is a separate agreement. **[COUNSEL]** tax treatment and any discount promises. |
| Users | **[ASSUMPTION]** up to 10 named users per partner, each with MFA enrolled. |
| Exclusivity | None either way. **[ASSUMPTION]** |

## 3. Scope: what the partner may do
- Create one organisation and invite named users.
- Audit source code: JS/TS first, Python second (OWNER-DECISIONS Part 1 item 2). Other languages get line counts only and are shown as "not assessed".
- Read results, download reports (HTML, JSON, CSV, PDF, SARIF), and request deletion.

## 4. Scope: what is out of the pilot (until gates)
| Capability | Rule | Switch |
|---|---|---|
| Source ingestion | **Read-only GitHub App** (contents:read only) or **ZIP upload**. No write permission of any kind. | Write scope needs G4 and per-partner opt-in; a separate write App is an open decision (D-2026-38). |
| AI features | Tier `zdr_only` only (provider with a recorded zero-data-retention contract), **or AI switched off per partner**. Proposed default **[ASSUMPTION]**: AI off until counsel has signed vendor terms. Needs `FEATURE_AI_ENABLED` plus a per-org opt-in (the per-org opt-in control in the web is still missing, D-2026-34). | The `standard` tier is not offered. |
| Mode B (running customer code, tests, AI fix verification) | Off. | `FEATURE_MODE_B_ENABLED` and gate G4 (independent sandbox escape test). |
| Remediation and pull requests to the partner repo | Off. The product shows findings only. | `FEATURE_REMEDIATION_WRITE_ENABLED`, G4, per-partner opt-in. |
| Live scans of running systems (Mode C) | Off. | `FEATURE_LIVE_SCAN_ENABLED`, gate G5, ownership attestation, counsel. |
| Billing | Off. | `FEATURE_BILLING_ENABLED`. |
| Enterprise controls | SSO, enforced MFA, per-tenant keys, BYOK or self-hosted LLM, data residency and a SOC 2 report are **not available**. See section 7. | Phase 7. |

The agreement should state that the provider will not enable any switch above for the partner's data without the partner's written opt-in.

## 5. Provider data and security commitments
- Data processed: source code and metadata the partner submits, plus account data of invited users. **[COUNSEL]** whether the partner treats source code as personal data; a DPA is needed either way.
- Isolation: per-tenant row-level security and a per-tenant object-key prefix (isolation suite 955/955 in test; not yet externally reviewed).
- Secrets: the product is designed never to store, log or show a secret value (masking layers; test evidence only).
- Retention: default source retention 30 days, report retention 90 days (D-2026-24; **[ASSUMPTION]** pilot may set shorter). Partner can delete source on demand. **[COUNSEL]** exact deletion promise: backups may keep copies for a period, so do not promise instant total erasure. Do not sign until the history-bundle and manifest deletion gap is closed.
- Sub-processors: list produced by counsel and attached (hosting, object storage, any LLM vendor if AI is on, email provider). Change notice: **[ASSUMPTION]** 30 days.
- Provider access to partner source: none by default; support access only when the partner grants it (D-2026-45).
- Hosting location: **[ASSUMPTION]** one region, named in the agreement. Residency is a record only, not a guarantee (D-2026-43).

## 6. Support and incident notification
- Named contact: the founder, by email. **[ASSUMPTION]** business-hours best effort, first reply within 1 business day. No uptime SLA and no 24/7 on-call (state this plainly; solo operator).
- Weekly feedback loop (see weekly-feedback-template.md).
- Security incident affecting partner data: notify within **[ASSUMPTION]** 72 hours of confirming it (shorter if counsel or partner policy needs it), stating what is known, which data, and next steps. **[COUNSEL]** final timeframe and the definition of an incident.
- Planned downtime and known-issue notices by email.
- Vulnerabilities the partner finds in the product: coordinated-disclosure clause and a contact (SECURITY.md exists in the repo).

## 7. Disclosed gaps (must appear in the agreement or a schedule)
Not met today, target Phase 7 (docs/12 section 2a): SSO, enforced MFA (TOTP is available per user; org-level enforcement is staged code, unproven), per-tenant encryption keys, BYOK or self-hosted LLM, data residency, SOC 2 report. A partner that needs any of these before pilot start is out of scope for the beta. Also disclose: no external penetration test yet; accuracy numbers as in partner-faq.md; at the time of writing no real GitHub App run and no real LLM vendor run.

## 8. Partner responsibilities
- Submit only code it has the right to submit.
- Enrol MFA for its users and protect credentials.
- Give feedback weekly and label false positives and misses (accuracy-feedback-process.md).
- Not scan or attack systems it does not own; not use the product to build a competing product (**[COUNSEL]** wording).
- Not rely on the product as its sole security or compliance control.

## 9. Feedback and intellectual property
- Partner keeps all rights in its code and data.
- Feedback (labels, comments) may be used by the provider to improve the product. Partner source code is **not** copied into the fixture corpus; fixtures are rebuilt as synthetic reproductions (docs/10: fixtures are "never real customer code"). **[COUNSEL]** confirm, and state what may be retained from a partner finding (pattern description, rule id, no code).
- Aggregated accuracy numbers may be published without naming partners.

## 10. No claims, no publicity
- Neither party calls the product "enterprise-ready", "compliant", "certified" or "secure" in marketing or the agreement (docs/12 section 2a). Reports say "no issues found in assessed scope".
- Partner is not named publicly, and no logo or quote is used, without separate written consent.
- Outputs are advisory, not legal, compliance or audit opinions (licence classification is informational only, D-2026-20).

## 11. Liability, warranty, other legal terms **[COUNSEL]**
Warranty disclaimer ("as is" pilot software), liability cap suitable to a free pilot, indemnity scope, governing law, mutual confidentiality, insurance (founder to check whether any cover exists), export and sanctions, and the EU Cyber Resilience Act question (OWNER-DECISIONS Part 1 item 7; the CLI and CI Action are not offered in the pilot).

## 12. Termination and data exit
- Either side may end the pilot on 14 days written notice **[ASSUMPTION]**, immediately for security cause.
- On end: partner may export reports; provider deletes the partner's org data (source, reports, accounts) within **[ASSUMPTION]** 30 days of written request and confirms in writing, subject to backup lag (**[COUNSEL]**).

## 13. Exit to general availability (G6)
GA follows Phase 7 acceptance, a closed external pen-test, restore evidence, a published accuracy report, and partner feedback incorporated (docs/12 section 2a). Proposed offer **[ASSUMPTION]**: first right to convert to a paid agreement on then-current terms, with a time-limited design-partner discount set by the founder. No price is promised in the pilot agreement. Conversion is optional for the partner.

## 14. Founder decisions needed before counsel starts
1. Product and company name. 2. Pilot length. 3. Whether AI is off for every partner. 4. Number of partners at once. 5. Hosting provider and region. 6. A backup contact if the founder is unavailable (even part-time).
