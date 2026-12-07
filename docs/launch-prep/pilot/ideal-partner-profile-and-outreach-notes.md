# Ideal partner profile and outreach notes

Status: DRAFT, 2026-12-02. No real organisations are named in this file; segments and roles are assumptions to be tested. Do not send outreach before the founder decides the product name and counsel has seen the term sheet. Approach is conversation first; no uploads, no promises of readiness.

## 1. Who to approach (profile)
Fit signals (all **[ASSUMPTION]** until validated by real conversations):
- Enterprise or regulated organisation with an engineering team of roughly 20 to 300 people, with an application security or platform security function (even one person).
- Main stack is JavaScript/TypeScript or Python (the only languages with real coverage). Repos on GitHub (read-only App) or exportable as ZIP.
- Has a lockfile culture (needed for dependency checks).
- Already reviews security findings and can label true and false positives each week.
- Understands design-partner software: tolerant of rough edges, wants influence, not a finished product.
- Can accept the disclosed gaps: no SSO, no enforced MFA, no per-tenant keys, no BYOK, no residency, no SOC 2, no SLA.
- Willing to sign a pilot agreement and run a security questionnaire process with you, and to give feedback within a week.
- Contact is a hands-on practitioner plus someone who can sign (a security lead, a head of engineering, or a CISO delegate).

Segments to consider **[ASSUMPTION]**, ranked by likely fit:
1. Mid-size software companies selling to regulated buyers, with a small AppSec team who feel the audit-evidence burden.
2. Regulated-sector in-house engineering teams (finance, health, public sector suppliers) with modest code volume who will be tolerant of limits because the pilot is read-only and has no live scanning.
3. Consultancies or MSSPs auditing client code, **only if** the pilot agreement keeps client code out of scope unless the client has agreed. Higher risk; do later.

Poor fit (decline politely for now):
- Needs SSO, enforced MFA, BYOK, residency, SOC 2 report or an SLA before starting.
- Wants Mode B, automatic fixes, pull requests or live scanning on day one.
- Mainly Java, Go, C#, PHP, Ruby (only line counts today).
- Wants an exclusive deal, a public logo or marketing claims, or wants the product as its only security control.
- Cannot label findings or give weekly feedback.
- Very large monorepos beyond current ingest limits (100 MiB zipped, 20000 files, provisional).
- Highly sensitive code (defence, crypto keys in repos) before external review is closed.

## 2. How many and in what order
- Target 3 to 5 overall (docs/12 section 2a); start with 1 or 2 so a solo founder can support them. Add the next only after the weekly loop is sustainable (suggest under about 4 hours per partner per week).
- Mix: at least one partner on ZIP-only (lowest integration risk) and one on read-only GitHub, once the installation-ownership fix and egress rules are in place.

## 3. Where to find them
Founder's own network first (former colleagues, security and platform leads), then introductions from them. Security practitioner communities and meetups where you can have conversations. Avoid mass cold email and avoid any public signup page in the pilot (no self-serve). No lists are provided here; build one yourself and record only business contacts you have a lawful reason to contact **[COUNSEL]** (outreach and data-protection rules vary by country).

## 4. What to ask in a first conversation (30 minutes)
Discovery, not a pitch:
1. How do you review code for security and quality today? Who does it, how often, with which tools?
2. What is the most painful part (volume of false positives, evidence for auditors, coverage gaps, onboarding new repos)?
3. What languages and repo hosting do you use? Do your repos have lockfiles?
4. What are the hard requirements before a vendor may see your source? (questionnaire, DPA, region, SSO, SOC 2, pen test, sub-processors, LLM policy)
5. How do you feel about AI reading your code? Off, or only zero-data-retention providers?
6. If a tool showed a score, how would your leadership read it? What would worry you about a score?
7. Who would own the pilot, and could they label findings weekly for 90 days?
8. What would make you stop the pilot after two weeks?
9. What would success look like to you at day 90? What would you pay for, in rough terms, if it did that? (listen only; do not quote prices)
10. Who else must say yes (security, legal, procurement) and how long does that usually take?

## 5. What to tell them (honest summary, no overclaim)
- This is a pilot of a code audit tool built by one person. It reads your code only; it does not run it, change it or scan live systems.
- Today it works on JS/TS and Python, reports what it could not check, and never says "secure".
- Missing today and planned for a later phase: SSO, enforced MFA, per-tenant keys, BYOK, data residency, SOC 2.
- Accuracy so far is measured on synthetic apps; their feedback is the point of the pilot.
- A written pilot agreement, DPA and sub-processor list come first; no code moves until then.
Do not say: enterprise-ready, compliant, certified, secure, "AI finds all bugs", or give availability promises.

## 6. Short outreach message (starting point, adapt to your voice)
Subject: Design partner pilot for a code audit tool (read-only)

Hi <NAME>,
I am building a code audit tool (`<PRODUCT NAME>`) and I am looking for 3 to 5 teams to shape it as design partners. It reads your repository (read-only GitHub access or a ZIP), runs security, dependency, secret and quality checks, and reports what it could not check as clearly as what it found. It is early: no SSO, no SOC 2 report and no SLA yet, and I will list those gaps up front.
Would you be open to a 30 minute conversation about how your team reviews code today? Nothing needs to be shared or installed for that.
<YOUR NAME>

Follow-up after a good call: send the partner-faq.md and the pilot-term-sheet.md headings (not the draft with internal assumptions) and propose a legal and security review step.

## 7. Qualification scorecard (fill per prospect, 0 to 2 each)
| Criterion | 0 | 1 | 2 |
|---|---|---|---|
| Stack fit (JS/TS, Python) | none | mixed | main |
| Can accept disclosed gaps | no | maybe | yes |
| Weekly labelled feedback | no | some | yes |
| Pain is real and current | no | vague | specific |
| Decision path under 8 weeks | no | unclear | yes |
| Read-only GitHub or ZIP workable | no | with effort | easy |
| Contact is hands-on | no | indirect | yes |
Proceed to term-sheet discussion at 10 or more of 14 **[ASSUMPTION]**, and only with no automatic-no items from the poor-fit list.

## 8. Tracking
Keep a private sheet (outside the repo): prospect code name, segment, contact role, date, scorecard, blockers, next step, legal status. Never put partner names or contacts in this repository. Review monthly against the 3 to 5 target.

## 9. Risks to watch
- Founder time: support load grows with each partner; cap at what you can sustain.
- Hard enterprise asks arriving before Phase 7: record them (weekly form section 6) and use them to re-sequence Phase 7 (SSO, enforced MFA, per-tenant keys first, per docs/12 section 2a).
- Pressure to enable features early (Mode B, PRs, live scans): refuse until the gate evidence exists and the partner opts in.
- Over-selling accuracy: quote only fixture numbers and the limitations list.
