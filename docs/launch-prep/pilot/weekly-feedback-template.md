# Weekly feedback template (design-partner pilot)

Status: DRAFT, 2026-12-02. Send each week (suggest Monday), collect by Thursday, review with the partner on a 30 minute call or by email. One copy per partner per week. Do not paste source code, secret values or customer data into this form; reference audit id, finding id, file path and line only.

Header
- Partner (code name only, for example "Partner A"): ____
- Week of: ____    Filled by: ____    Product version or build: ____

## 1. Usage this week
| Item | Number |
|---|---|
| Audits run | |
| Projects audited (GitHub / ZIP) | |
| Active users | |
| Audits that failed or errored | |

## 2. Findings review (see accuracy-feedback-process.md for definitions)
List each finding reviewed. Add rows as needed.
| Audit id | Finding id | Module | Label (TP / FP / unsure) | Severity right? (yes / too high / too low) | Note (no code) |
|---|---|---|---|---|---|
| | | | | | |

Known real problems the product did NOT report (missed findings), described without code:
| What the issue is (type, CWE if known) | Where (file path only) | Module you expected | How you know it is real |
|---|---|---|---|
| | | | |

## 3. Understanding the output
1. Was anything in the results confusing? (score, coverage, "not assessed", report wording): ____
2. Did anyone read a score or "no issues" as proof of security? Yes / No. Details: ____
3. Was the "Will NOT run and why" list clear? ____

## 4. Value
1. Did a finding change something you did? (fixed a bug, opened a ticket, changed a process): ____
2. Time spent triaging this week (hours): ____
3. Would you run this on every pull request or release? Yes / No / Maybe. What is missing? ____
4. Rate overall usefulness this week, 1 to 5: ____

## 5. Reliability and support
| Item | Detail |
|---|---|
| Outages, errors, slow audits (when, audit id) | |
| Support requests made, and time to reply | |
| Anything that felt unsafe, surprising or like an overreach | |

## 6. Security and compliance questions raised by your team
(for example questionnaire items we could not answer; these shape Phase 7 order)
| Question or requirement | Who asked | Blocking for you? (Y/N) |
|---|---|---|
| | | |

## 7. Asks
- Top 3 improvements you want: 1) ____ 2) ____ 3) ____
- Features you would NOT want switched on (so we know what to protect): ____
- Data deletion or retention changes you want: ____

## Provider notes (founder fills after the call; keep internal)
- Actions and owner and date: ____
- New fixtures to create (link accuracy-feedback-process.md item ids): ____
- Bugs filed: ____
- Gap-list changes (SSO, MFA enforcement, keys, residency, SOC 2): ____
- Incident or near-miss to record: ____
