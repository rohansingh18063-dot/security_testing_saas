# Accuracy feedback process: partner findings feed fixtures

Status: DRAFT, 2026-12-02. Applies docs/10 section 2 and 3 (fixture corpus, ground truth, thresholds) and the existing process: "false positives we meet become fixtures". Hard rule from docs/10: fixtures are synthetic or permissively licensed and **never real customer code**. Related: docs/accuracy/README.md, fixtures/README.md, fixtures/ground-truth.schema.json, docs/rules-authoring.md, tools/accuracy-harness.

## 1. Principles
1. Partner code never enters the repository, fixtures, tickets, chat logs or prompts. Only a description and a rebuilt synthetic reproduction do.
2. Honest numbers: do not edit ground truth or loosen a rule to make a gate pass (OWNER-DECISIONS Part 1 item 4). Fix the rule or adapter, then re-run.
3. Partner labels are evidence, not truth. The founder confirms each label before it changes a number.
4. Publish accuracy only from fixture runs, with dataset version and date (docs/10 section 3).

## 2. Labels (used in the weekly form)
- **TP (true positive):** finding is real.
- **FP (false positive):** finding is wrong, in the partner's judgement, with a short reason.
- **FN (false negative or miss):** a real issue the product did not report.
- **Severity disagreement:** finding real but severity too high or too low.
- **Unsure:** needs the founder and partner to look together.

## 3. Intake
1. Partner submits labels in the weekly form (audit id, finding id, module, label, reason). No code.
2. Founder logs each non-TP item in a private tracker **[ASSUMPTION]** (a spreadsheet kept outside the repo, with columns: item id, partner code name, audit id, finding id, module, rule id, label, status, fixture id, resolution date). The repo gets only the anonymised fixture.
3. Triage within 5 business days: confirm label by reading the finding in the product, using the partner's description. If the partner agrees to a screen share, view the code without copying it.

## 4. Classify the cause
| Cause | Typical fix | Fixture target |
|---|---|---|
| Rule too broad (FP) | Narrow the rule or add a safe-pattern exception | Add a true negative to a `safe-*` fixture |
| Rule missing a variant (FN) | New or extended rule, per docs/rules-authoring.md | Add a planted issue to a `vuln-*` fixture |
| Adapter or normaliser bug (duplicates, wrong module) | Fix adapter, for example CWE-798 routing to module 06 | Existing fixture plus a regression assertion |
| Severity rubric mismatch | Review rubric in docs/03 section 0.1; change only with reasoning | Ground-truth severity expectation |
| Not decidable by pattern | Document as a known limitation (docs/03 module limits and the partner FAQ), do not fake a rule | None; add to known false-negative classes |
| Unsupported language or missing lockfile | Document as "not assessed"; roadmap decision | None |
| Environment or data (stale vulnerability DB) | Check freshness shown in report | None |

## 5. Build the synthetic reproduction
1. Write the smallest new code (founder-authored, not copied or lightly renamed from the partner's) that has the same shape: same framework, same call pattern, same data flow. Change names, strings and structure enough that it is clearly not the partner's code. If it cannot be reproduced without partner text, record it as a limitation, not a fixture.
2. Place it in the matching fixture: `fixtures/vuln-*` for misses, `fixtures/safe-*` for false positives. JS/TS and Python only (current MVP languages). A new fixture directory only if no existing stack fits.
3. Update `GROUND_TRUTH.yaml` (validate against fixtures/ground-truth.schema.json) with rule, file, line, CWE and severity expectation, and mark true negatives explicitly.
4. If the fixture involves secrets, use fake placeholders that the allowlist does not hide, and re-check masking: no secret value in any output.
5. Run the validators and accuracy scripts (founder runs them when ready; this document does not start anything): `node scripts/validate-fixtures.mjs`, then the module script (`scripts/accuracy-secrets`, `accuracy-deps`, `accuracy-appsec`), then compare with the baseline in docs/accuracy.

## 6. Gate and record
1. Thresholds (docs/10 section 3): rule enters the default profile only if precision is at least 0.8 on fixtures and FP rate on `safe-*` is at most 5%. Low-precision rules ship as `potential` or opt-in.
2. Record before and after numbers in the module baseline file; note the cause and fixture id. Update docs/accuracy/phase1-baseline-summary.md style summary at each release.
3. Add a unit or rule test (`semgrep --test` for rule changes) so the fix cannot regress.
4. Tell the partner the outcome in the next weekly call: confirmed FP fixed, miss added, or limitation documented, with the release in which it lands. Do not promise dates beyond what the founder controls.

## 7. Measuring partner-reported accuracy (informational)
- Per partner and overall: labelled TP, FP, FN counts per module; partner-observed precision = TP / (TP + FP) over labelled items.
- Mark these numbers "partner-labelled, small sample, not comparable to fixture numbers". They guide priorities and never replace the fixture gates or appear in marketing.
- Track time-to-triage and time-to-fixture; target **[ASSUMPTION]**: triage in 5 business days, fixture merged in 15.

## 8. Confidentiality checklist before any fixture commit
- [ ] No partner name, domain, repo name, path or unique string appears.
- [ ] Code is rewritten, not copied.
- [ ] Partner agreed in the pilot agreement that anonymised pattern reproductions are allowed (pilot-term-sheet.md section 9, counsel to confirm).
- [ ] No secret-shaped real value.
- [ ] Ground truth validated; secrets and masking tests still pass.

## 9. Escalation
- A finding that exposes a real secret value in a report or log: stop, treat as a security incident (see pilot-term-sheet.md section 6), rotate evidence, tell the partner within the agreed window.
- A cross-tenant data sighting: stop, treat as top-priority incident.
- A suspected missed Critical that the partner may be exposed to: tell the partner the same day, in plain language, and that the product's limitations section applies.
