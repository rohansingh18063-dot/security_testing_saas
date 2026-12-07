# @audit/accuracy-harness

Scores scanner output against fixture ground truth (docs/10 section 3). It only reads JSON; it never runs scanners or scanned code.

Run it with `pnpm --filter @audit/accuracy-harness accuracy -- <args>` (uses `tsx`; run `pnpm -r build` first so `@audit/shared` has its `dist`).

## Flow

1. Scan a fixture in `fixtures/<name>` with the sandboxed scanners (`workers/scanners`).
2. The scanner adapters normalize the output to an array of `NormalizedFinding` (see `packages/shared/src/finding.ts`) and save it as JSON.
3. Run the harness (there is no built `bin`; the CLI always runs from source through the `accuracy` script, which calls `tsx src/cli.ts`):

   ```
   pnpm --filter @audit/accuracy-harness accuracy -- --fixture fixtures/vuln-express-shop \
            --findings out/vuln-express-shop.findings.json \
            --out docs/accuracy/2026-12-baseline-vuln-express-shop.md \
            --json docs/accuracy/2026-12-baseline-vuln-express-shop.json \
            [--gate]
   ```

4. Commit the baseline report in `docs/accuracy/`. Compare it with the previous one whenever a rule, scanner or scanner version changes.

Exit codes: `0` normally; `1` only when `--gate` is passed and a gate fails; `2` for usage or input errors.

## Matching rule (fixtures/README.md)

A finding matches an issue when `moduleId` and `file` are equal and `|line difference| <= 3`. Module 05 (dependencies) matches on `file` plus the package name appearing in the finding title or description. Each issue is matched at most once, and a finding is used at most once; extra findings for the same issue count as false positives. Issues with `confirmed: false` are excluded from recall and listed separately; findings that match them are not false positives.

## Metrics

Per module and overall: true positives, false positives, false negatives, precision, recall. Findings that hit a safe fixture look-alike are false positives and are also counted as "lookalike hits". The safe-fixture false-positive rate is findings per safe fixture.

## Thresholds

From docs/10 section 3: precision >= 0.8 and safe-fixture false-positive rate <= 5%. The doc sets no recall threshold, so recall is reported, not gated. See `src/gates.ts`. With one finding or more on a single safe fixture the rate is >= 1, so in practice any finding on a safe fixture fails the gate until the corpus is larger.

## Development

Tests use vitest (`pnpm --filter @audit/accuracy-harness test`). Library entry: `src/index.ts`.
