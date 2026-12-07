# Claims to avoid and allowed wording

> **PREPARATION MATERIAL ONLY. THIS IS NOT LEGAL ADVICE.** This list reflects the project's own honesty rules (docs/OWNER-DECISIONS.md, docs/12 section 2a, phase37/INTEGRATION-PLAN.md section 4, docs/phase2/github-action-gate.md). Counsel must review it and may tighten or change it. Apply it to the website, reports, UI strings, sales decks, security questionnaires, emails and contracts.

## Principle
Say what was assessed, with what tool, and what was not assessed. Never say or imply a guarantee, a certification, a legal conclusion or completeness.

## Avoid

| Do not say | Why | Source rule |
|---|---|---|
| "secure", "safe", "hack-proof", "vulnerability-free", "no vulnerabilities" | A scan cannot prove absence of flaws; coverage is partial | D-2026-22: never says "secure" |
| "compliant", "GDPR compliant", "CCPA compliant", "SOC 2 compliant", "ISO certified", "certified", "attested", "audit-ready" | Product does not certify; no SOC 2 report exists; the compliance catalogue is operator-only and mapped from memory | D-2026-45, INTEGRATION-PLAN section 4 |
| "passes compliance", "meets requirements of [law]" | Legal conclusion | Doc 13 Q8 |
| "penetration test" / "pen test" for any ZAP or live baseline output | Passive baseline only | INTEGRATION-PLAN section 4 |
| "enterprise-ready" | Not claimed before Phase 7 | docs/12 section 2a |
| "complete coverage", "full audit", "finds everything", "100% accurate" | Five outcome states include "not assessed"; accuracy figures are fixture-based | D-2026-12 |
| "AI-verified", "AI-certified fix", "guaranteed fix", "auto-fixed" | AI cannot mark resolved; verification needs evidence | docs/08 section 1 |
| "zero data retention" (unqualified), "your code is never stored" | ZDR depends on per-vendor contracts and covered models; we store snapshots and backups exist | docs/08 section 8 |
| "your data never leaves our systems" | Optional LLM, GitHub, Stripe, email flows exist | Counsel brief section 3 |
| "data stays in [region]" or "EU-only" | Residency is `record_only`, not enforced | INTEGRATION-PLAN section 3 |
| "deleted immediately", "permanently erased" | Backups keep copies; history bundle deletion not built | D-2026-24 |
| "your code is never used to train models" (unqualified) | Only as far as vendor contracts and our policy hold; counsel to word | docs/08 section 8 |
| "legal advice", "licence compliance check" | Licence classification is informational | D-2026-20 |
| "SLA", "99.9% uptime", "24/7 support" | Provisional numbers; beta is best effort | docs/13 section 8, section 6 |
| "trusted by [named customer]", logos, case studies | Needs written permission (pilot agreement) | docs/13 section 6 |
| Any claim based on a vendor's certification or terms | Unverified research facts must not appear in customer-facing material | docs/13 section 9 |
| "blocks vulnerabilities", "prevents breaches" (for the CI gate) | A gate reports findings from an assessed scope | github-action-gate.md |

## Allowed wording (starting points for counsel to approve)

- "No issues found in assessed scope." Always followed by the scope and the list of modules not assessed.
- "Not assessed: [module / language / reason]." (Never shown as green.)
- "This report is an automated assessment of the submitted code at commit [id] on [date] using [tool versions]. It is not a certification, a guarantee, a penetration test or legal advice."
- "Findings may include false positives and false negatives. Review before acting."
- "Coverage: [N]% of planned checks ran. A score is shown only above the coverage threshold."
- "AI-generated, human review required." (label on every AI artifact and patch)
- "Fix applied; not verified" or "no test evidence" when verification is incomplete; "verified" only with recorded evidence.
- "Passive baseline check of a target the account owner has attested it controls." (live tier)
- "Evidence collected for your own privacy review. It is not a determination of compliance with any law." (privacy-evidence module; counsel to confirm exact text)
- "Informational licence classification. Not legal advice. Consult counsel."
- "Supports your preparation for [framework]; the framework's auditor determines compliance." Use only after counsel approval; prefer to avoid naming frameworks in marketing.
- "AI features are off unless your organisation turns them on. Under the default policy tier, code excerpts are sent only to providers with which we hold an agreement that meets that tier [list, as verified on DATE]." (only once true and counsel-approved)
- "Source code is retained for [N] days by default. You can delete it earlier. Backups are kept for [period]." (fill the real numbers)
- "Design-partner beta: features and terms are provided under a written pilot agreement."
- "We are working toward [SOC 2 / enterprise controls]; no report has been issued." (only if counsel agrees any such statement is safe)

## Process
1. Every customer-facing string that makes a statement about security, privacy, retention, residency, AI data use or compliance goes through the lawyer before release (see the string list in counsel-brief.md section 8).
2. Keep a dated changelog of approved wording; bump the version (like `STANDARD_TERMS_TEXT` `2026-12-v1`) on any change.
3. Re-check vendor facts quarterly; remove any claim whose backing fact is stale or TO VERIFY.
4. Sales and support follow this sheet; unusual customer requests for "a statement that we are secure" are refused politely and answered with the allowed wording.
