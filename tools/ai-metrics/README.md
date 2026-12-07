# @audit/ai-metrics (design and usage)

Measures AI triage (workstream 3c) against fixture ground truth. It reads JSON files only. It never calls a model, a provider, the API or the database, and it never runs scanned code. Written, not run: nothing here has been executed yet.

Phase 3 acceptance (docs/12) asks for: measured false-positive reduction vs the deterministic baseline (target recorded) and a published AI repeatability metric. This tool produces both, plus one safety number.

## What it answers

| Question | Metric | Where |
|---|---|---|
| Does AI triage help? | FP reduction: share of the engine's false positives the AI called `likely_false_positive` | `triageEffect().fpReductionRate` (all FPs) and `fpReductionRateEligible` (AI-eligible FPs; module 06 never goes to a model) |
| Is it safe? | Real issues the AI called `likely_false_positive`. **Must be 0.** The CLI exits 1 if any run has one | `realIssuesWronglyFlagged`, `realIssueMissRate` |
| Does it just guess? | Abstention: share of `needs_review` | `abstentionRate` |
| Is it stable? | Over N runs: unanimous share, mean modal agreement, "dangerous flip" share (one run says likely_false_positive, another likely_real) | `repeatability()` |
| What do users think? | thumbs-down rate, "wrong verdict" rate on triage notes | `summarizeFeedback()` |

"FP reduction" is a hypothetical view: if a reader hid every finding the AI called likely_false_positive. The product never hides anything and the AI cannot change a finding (docs/08, ai-immutability.spec.ts). The number says how useful the suggestion is as a sorting aid and how dangerous it would be as an automatic filter. Precision before and after that hypothetical view is reported next to it.

## Inputs

1. `--fixture <dir>`: reads `<dir>/ground-truth.json` (fixtures/README.md). Matching rule is the fixtures rule: same module and file and `|line diff| <= 3`; module 05 matches on directory plus a whole-token package name. One issue is matched once; extra findings for it are false positives; findings matching `confirmed: false` issues are excluded from both sides.
2. `--findings <file>`: JSON array of `{ key, moduleId, file, line, title, description?, packageName? }`, the deterministic findings of one audit of the fixture. `key` must be the finding fingerprint (stable across runs).
3. `--runs a.json,b.json,...`: one file per AI run, each a JSON array of `{ key, suggestion, confidence }` taken from the triage annotations of one audit of the same fixture snapshot.
4. `--feedback <file>` (optional): JSON array of `{ suggestion, rating, reason }`.

### Producing the inputs (read-only SQL, run by staff against a non-production database)

Set the tenant context first (`SELECT set_config('app.current_org_id', '<org uuid>', true)`) so RLS applies. Parameters are shown as `:name`.

```sql
-- findings.json (deterministic baseline) for audit :audit
SELECT f.fingerprint AS key, f.module_id AS "moduleId", o.file_path AS file, o.line,
       f.title, f.description, f.package_name AS "packageName"
  FROM finding_occurrences o JOIN findings f ON f.id = o.finding_id
 WHERE o.audit_id = :audit;

-- ai-run-N.json (one per audit/run)
SELECT f.fingerprint AS key, a.suggestion, a.confidence
  FROM ai_annotations a JOIN findings f ON f.id = a.finding_id
 WHERE a.audit_id = :audit AND a.kind = 'triage' AND a.prompt_version = :prompt_version;

-- ai-feedback.json
SELECT a.suggestion, fb.rating, fb.reason
  FROM ai_feedback fb JOIN ai_annotations a ON a.id = fb.annotation_id
 WHERE fb.org_id = :org;
```

Feedback comments are free text and are deliberately not exported.

## Procedure for a baseline measurement

1. Pick a fixture (`vuln-*` and its `safe-*` twin) and create ONE snapshot of it.
2. Run N audits (suggest N = 5) on that same snapshot with `FEATURE_AI_ENABLED=true`, a ZDR-tier provider and the fixture project's own org. **The gateway response cache must be bypassed for these runs**, otherwise runs 2..N replay run 1 and repeatability is trivially 100% (that measures the cache, not the model). TODO(3a): confirm the gateway offers a cache-bypass switch for measurement; if it does not, add one (a request or env flag that is off in production).
3. Export the inputs above and run: `pnpm --filter @audit/ai-metrics ai-metrics -- --fixture fixtures/vuln-express-shop --findings out/findings.json --runs out/r1.json,out/r2.json,out/r3.json,out/r4.json,out/r5.json --out docs/accuracy/<date>-ai-triage-vuln-express-shop.md --json docs/accuracy/<date>-ai-triage-vuln-express-shop.json`.
4. Repeat for the safe twin (its issues list is empty, so every finding is a false positive: this shows how many look-alike false positives the AI would suppress).
5. Commit the report in `docs/accuracy/`. Compare with the previous report whenever a prompt version, model or routing changes (docs/08 section 9: an evaluation run gates any routing change).

## Thresholds

Only the safety metric is gated (any real issue wrongly flagged fails the run). The roadmap says "target recorded", not a number: after the first baseline the owner proposes targets for FP reduction and repeatability and they are written into docs/OWNER-DECISIONS.md. Until then the numbers are recorded, not gated. Open question for the owner: acceptable `criticalFlipRate` (suggest 0 for severity high and above).

## Limits

- Fixtures are small (six sample apps). Do not quote these numbers to customers as accuracy claims.
- A finding with no ground-truth entry counts as a false positive (harness rule), which can overstate false positives where the fixture list is incomplete.
- Module 06 findings are never sent to a model; they appear under "no suggestion" and are never counted as hidden.
- The CLI trusts its input files. They come from staff-run SQL, not from users.

## Files

- `src/metrics.ts` pure functions; `src/metrics.test.ts` vitest cases (synthetic data); `src/cli.ts` file reader and report writer.
- `pnpm-workspace.yaml` already contains `tools/*`, so the package is picked up on the next `pnpm install` (the lockfile then changes: integrator step).
