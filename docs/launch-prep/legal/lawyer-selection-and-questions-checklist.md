# Lawyer selection and questions checklist

> **PREPARATION MATERIAL ONLY. THIS IS NOT LEGAL ADVICE.** A practical checklist for the owner to find, brief and manage counsel. It names no firm and makes no claim about any real firm.

## 1. What expertise you need
Tick what you can cover with one firm; otherwise plan two engagements.
- [ ] Technology and SaaS contracts (ToS, pilot agreement, liability caps, acceptable-use)
- [ ] Data protection (GDPR / UK GDPR, DPAs, transfers, sub-processors)
- [ ] Open-source licensing (AGPL, GPL, LGPL, MPL) in a hosted-service context
- [ ] EU product regulation (Cyber Resilience Act) and, if relevant, AI regulation
- [ ] Computer-misuse / unauthorised-access law relating to scanning third-party-reachable systems
- [ ] Experience with security or developer-tool startups
- [ ] Jurisdiction match: our entity's location [TBD], first partners' location [TBD]
- [ ] Trademark clearance for the product name (may be a separate specialist)

## 2. Finding candidates
- Ask the pilot partners' procurement or legal team which firms they respect (do not share confidential details).
- Ask other founders in the developer-tools space for referrals.
- Check bar or law-society directories for specialisms; check for conflicts (for example the firm acting for a likely vendor or competitor).
- Shortlist 3. Request a scoped quote from each.

## 3. Screening questions for each candidate
1. Have you advised SaaS or developer-security companies? How many, how recently?
2. Have you handled the EU Cyber Resilience Act for software or CI tooling? Will you give a written view, or only a general briefing?
3. Have you reviewed AGPL, GPL and LGPL exposure for hosted services that run third-party tools as separate processes?
4. Do you have a DPA and sub-processor process for products that send customer data to AI vendors?
5. Can you cover the jurisdictions in section 1, or work with local counsel? Who coordinates?
6. Who will do the work (partner or associate)? Expected turnaround for a written memo?
7. Fee model: fixed fee per deliverable, capped hourly, or retainer? What is excluded?
8. Can you provide templates (ToS, DPA, pilot agreement, AUP, privacy policy) as part of the scope or at extra cost?
9. How do you handle confidential or privileged material, and do you use AI tools on client documents?
10. Conflicts check: any relationship with the AI vendors, cloud providers, or competitors?
11. Will you review customer-facing product strings in context (UI text, reports) and not only contracts?
12. Will you speak to our pilot partners' counsel when they push back on the DPA?

## 4. Scope to quote against
Give each candidate the counsel-brief.md and ask for a fixed-scope quote covering:
- [ ] Written memo answering the 38 numbered questions (yes / no / conditions)
- [ ] Customer templates: ToS, DPA, pilot agreement, acceptable-use policy (live scanning), privacy policy
- [ ] Sub-processor list approach and notice wording
- [ ] Review of the customer-facing strings listed in counsel-brief.md section 8
- [ ] Review of claims-to-avoid-and-allowed-wording.md
- [ ] Open-source licence position for the tools in questions 21-25
- [ ] Must-change list for the product docs
- [ ] Priority order: if budget is short, do (1) DPA + pilot agreement + ToS, (2) LLM vendor terms and sub-processors, (3) CRA question before any Action ships, (4) live-scan and Mode B terms before those features go live

## 5. Before the first meeting (owner to prepare)
- [ ] Decide entity location and type (or tell counsel it is undecided)
- [ ] Decide the first design partners' country and the cloud region shortlist
- [ ] Extract the current text of each string in counsel-brief.md section 8
- [ ] Gather the vendor terms the owner has actually read (mark anything unread as TO VERIFY)
- [ ] List open items that affect advice: GitHub installation-ownership fix, deletion gaps, egress controls (counsel-brief.md section 9)
- [ ] Prepare a one-page architecture and data-flow diagram from docs/04 and docs/08
- [ ] Set budget and a decision owner (docs/13 section 1 marks this an OWNER DECISION)
- [ ] Confirm a deadline: before gate G3 (design-partner beta)

## 6. Agenda for the first meeting
1. Product walkthrough (5 minutes) and what is OFF by default.
2. Roles and data flow; the processor assumption.
3. The highest-risk questions first: CRA and the Action, LLM vendor terms, live scanning authorisation, Mode B liability.
4. Template plan and order of work.
5. Timeline, cost, next steps, who talks to partners' counsel.

## 7. After the meeting
- [ ] Record each answer in a decision record (docs/13 section 10 template) with date and the counsel who advised.
- [ ] Update affected product docs and strings; bump text versions.
- [ ] Update owner-decision statuses yourself; the counsel memo is evidence, not the decision.
- [ ] Put re-review dates in the calendar (quarterly vendor re-verification; before each gate).
- [ ] Do not ship a gated feature (Action, Mode B, live scan, remediation write, billing, AI) until the relevant counsel answer is recorded.

## 8. Red flags in a candidate
- Promises a quick yes on the CRA or licensing questions without reading the architecture.
- Unwilling to put conditions in writing.
- Offers generic templates only, with no product-specific tailoring.
- No answer on who is responsible for jurisdictions outside their own.
- Pressure to claim "compliant" or "certified" in marketing.
