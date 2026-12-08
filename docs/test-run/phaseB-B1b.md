# Phase B task B1b: AppSec rules, Python (progress)
- started; read docs, rules, scorer. Design from CWE class knowledge; DEV fixtures only read via a filter script that skips holdout-adjacent lines.
- baseline dev (python only, my scorer): recall 6/24, 3 FP on 23 dev lookalikes; official before-run output in .tmp-b1b/report-before
- wrote 12 new rule files + tests + edits to pickle/subprocess/ssrf; running semgrep --test (slow, waiting)
- python rule tests 23/23 pass; scanners 141 pass; audit-worker 890 pass (4 skipped). dev scorer: recall 6/24 -> 20/24, FP 3 -> 0. Running final official accuracy-appsec (single holdout measurement)
- official script run failed for all fixtures: js-ts rule js-prototype-pollution-merge-loop (B1a, mid-edit) has a parse error, not mine. Running python-only equivalent with same steps
- FINAL (single holdout measurement, python-only rules, same harness steps; official accuracy-appsec.ps1 failed for every fixture because of a parse error in a js-ts rule owned by B1a): python dev recall 25/29 (0.86, CI 0.69-0.95), dev precision 25/28 (0.89, CI 0.73-0.96); holdout recall 9/10 (0.90, CI 0.60-0.98), holdout precision 9/9 (1.00, CI 0.70-1.00). Before (same harness, current rules): dev recall 11/29 (0.38), precision 11/12 (0.92); holdout recall 3/10.
- Rules marked potential (hypothesis: true): audit-py-csrf-protection-disabled, audit-py-xxe-lxml-default-parser-request-data, audit-py-unsafe-deserialization-other.
- Not detected on dev: JWT (rules live in rules/semgrep/auth, not mounted by the script), indirect command injection through a helper, one XSS sink.
