# Semgrep dedupe and AppSec accuracy baseline (2026-12-01)

## 1. Starter-rule dedupe

- `rules/semgrep/starter.yml` was already reduced to `rules: []` earlier (see `d2-images-scanners.md`). The two removed rules were `hardcoded-jwt-secret` and `flask-debug-true`.
- Coverage is retained by `js-ts/js-jwt-hardcoded-secret.yml` and `python/flask-debug.yml` (id `audit-py-flask-debug-enabled`). Both have positive and negative tests under `rules/semgrep/tests/`.
- I did not re-verify the coverage claim rule by rule beyond the passing test run below.
- Stale header comments in those two rule files said both rules "can run" or "would fire". I corrected them in this run. This is a comment-only change.
- `rules/semgrep/README.md` already documents the removal. Remaining mentions of the old ids are:
  - the historical integration notes (`docs/integration/c1-rules-js-ts.md`, `c2-rules-python.md`, `INTEGRATION-LOG-docs-ci.md`)
  - the status docs
  - `docs/decisions/D-2026-26-appsec-and-infra-modules.md`
  These are outside my edit scope and are left as history. `CONTRACT-CHANGES.md` already records the change.
- No rule-test file referenced the removed ids, and nothing in `scripts/` or `tools/accuracy-harness/src` does.

## 2. `scripts/test-semgrep-rules.ps1`

- It ran both suites (all rules against `rules/semgrep/tests`, then the api-routes suite) in the `audit-scanner-semgrep:local` container.
- The script exited 0, so semgrep reported every annotated test passing.
- This semgrep version printed no per-rule pass/fail summary lines to the captured output, only scan-status banners. I therefore cannot quote counts. The evidence is the exit code only.

## 3. `scripts/accuracy-appsec.ps1` against `fixtures/`

- The script ran with exit 0. The full generated report is `docs/accuracy/appsec-baseline.md`.
- Semgrep version 1.95.0. Only the js-ts and python rules were scanned (module 01). Misses in modules 05, 06 and 13 are expected because those modules are not scanned here.
- No rules were tuned.

| Fixture | Module 01 TP | FP | FN | Precision | Recall | Gate |
|---|---|---|---|---|---|---|
| safe-express-shop | 0 | 0 | 0 | n/a | n/a | PASS (0 findings) |
| safe-flask-notes | 0 | 0 | 0 | n/a | n/a | PASS (0 findings) |
| safe-next-blog | 0 | 0 | 0 | n/a | n/a | PASS (0 findings) |
| vuln-express-shop | 4 | 0 | 0 | 1.00 | 1.00 | PASS |
| vuln-flask-notes | 5 | 1 | 0 | 0.83 | 1.00 | PASS |
| vuln-next-blog | 4 | 2 | 1 | 0.67 | 0.80 | FAIL (precision below 0.8) |

The safe-fixture false-positive rate is 0.00 across all three safe fixtures.

### Misses, module 01 (in scope)

- VN-007, `app/api/admin/posts/[id]/route.ts:6`, broken access control (admin delete with no authorization check). There is no rule for it. The README lists "routes without an authorization check" as deliberately not a rule.

### Misses outside module 01 (not scanned by this script, so not a rule defect)

- Hardcoded secrets (module 06): VX-001 to VX-003, VF-001 to VF-003 and VN-001 to VN-003, 9 in total.
- Vulnerable dependencies (module 05): VX-008 to VX-010, VF-009 to VF-011 and VN-009 to VN-011, 9 in total.
- Module 13 Dockerfile items are unconfirmed in the ground truth and not found. They are excluded from recall: VX-011 and VX-012, VF-012 and VF-013, VN-012 and VN-013.

### False positives (all three are as reported by the harness)

- `vuln-flask-notes` `config.py:4`: `audit-py-hardcoded-secret-key` fires on the `SECRET_KEY` literal. The ground truth records that line as module 06 (VF-001), not module 01. It is arguably a true secret, but it is counted as an FP for module 01.
- `vuln-next-blog` `lib/auth.ts:7` and `lib/auth.ts:12`: `js-jwt-hardcoded-secret` fires on the `jwt.sign` and `jwt.verify` usage lines. The ground truth lists only the literal at `lib/auth.ts:4` (VN-001, module 06). So these are the same underlying issue attributed to a different module and line, not spurious code. They are counted as FPs, and they are the only reason vuln-next-blog fails the precision gate.

## 4. Observations (no changes made)

- The vuln-next-blog gate failure comes from ground-truth attribution (module 06 against module 01, and the literal line against the usage lines). It is not noisy matching. Options for the owner: reclassify these in the ground truth, or leave them as an honest FP count.
- I made no edits to the harness or fixtures.
- I did not stop or restart any container, and I did not touch the synora containers or ports 5432/6379. I ran no `pnpm install` and no commits. The semgrep and accuracy runs used throwaway `--rm` containers.
- I did not examine the generated work files in `.accuracy-out/`.
