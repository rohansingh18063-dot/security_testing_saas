# Authoring Semgrep rules

Rules for module 01 (AppSec) live in `rules/semgrep/` (JS/TS under the top level or a `js/` folder, Python under `python/`). They are our own work: never copy rules from vendor or community packs (docs/13 section 1, Q2). They are mounted read-only into the scanner container at `/rules` and are never fetched at scan time.

## Add a rule

1. **Write the rule** in a `.yml` file with one `rules:` entry.
   - `id`: short, kebab-case, unique. The adapter turns the last dot-separated part into the finding title.
   - `languages`, `severity` (`ERROR` becomes high, `WARNING` medium, `INFO` low), and a plain-language `message` that says what is wrong and how to fix it.
   - `metadata.cwe` (for example `CWE-89`) and `metadata.confidence` (`HIGH`, `MEDIUM` or `LOW`). The adapter reads both; `HIGH` maps to "likely", the others to "potential". A static match is never "confirmed".
   - Never print the matched line for hard-coded credentials; the adapter already drops snippets for CWE-798.
2. **Write a positive test** (code the rule must flag) and a **negative test** (look-alike code it must not flag) in `rules/semgrep/tests/`, with the same base name as the rule file and the language extension (for example `tests/python/sql-injection.py`). Annotate with comments on the line above the code:
   - `# ruleid: <rule-id>` (Python) or `// ruleid: <rule-id>` (JS/TS): this line must be flagged.
   - `# ok: <rule-id>` or `// ok: <rule-id>`: this line must not be flagged.
   Put only code files in `tests/`, no `.yml`, so the rule loader does not pick them up as rules.
3. **Run the rule tests**: `scripts/test-semgrep-rules.sh` (or `.ps1`). It runs `semgrep --test` in the sandboxed image (no network, read-only filesystem). Fix until it passes. The exact CLI form has not been verified against the pinned semgrep version; if it fails for a usage reason, fix the script and note it here.
4. **Check the accuracy harness**: `scripts/accuracy-appsec.sh` (or `.ps1`) scans the `vuln-*` and `safe-*` fixtures and writes `docs/accuracy/appsec-baseline.md`. If your rule targets an issue that exists in a fixture, add it to that fixture's `ground-truth.json` (see `fixtures/ground-truth.schema.json`) so recall counts it; add look-alike safe code to a `safe-*` fixture if you can.
5. **Apply the gate** (docs/10 section 3): module 01 precision must be >= 0.8 and the false-positive rate on the `safe-*` fixtures must be <= 5%. A rule that pushes either below the gate is tightened or removed before merge. Recall is reported but not gated.
6. Commit the rule, both tests and the regenerated baseline together, and diff the baseline against the previous one.

## Rules of thumb

- Prefer precise patterns (taint mode, `pattern-not`) over broad ones; a noisy rule costs more trust than a missed finding.
- Write messages in plain language and never claim the code is "secure" or "safe"; a rule that does not fire only means no match in the assessed scope.
- Do not put real secrets in tests. Use obviously fake values.
