# Phase A task A4: AppSec fixtures (progress)

- Ground truth and code are generated together (each ground-truth line number is recorded when the file is written, so they cannot drift).
- New fixture files: `vuln-express-shop/src/cases/<class>.js`, `vuln-next-blog/lib/cases/<class>.ts|tsx`, `vuln-flask-notes/cases/<class>.py`, and matching `safe-*` twins. Existing fixture files not modified.
- Schema: `fixtures/ground-truth.schema.json` gained optional `split` (dev|holdout) and `variant` (direct|indirect) on issues and look-alikes, and optional `cwe` and `category` on look-alikes. Backward compatible; `node scripts/validate-fixtures.mjs` passes for all vuln-*/safe-* fixtures.
- No realistic provider token literals used (checked by construction: only hex key examples, no sk_live/xox/AKIA/ghp_/AIza/SG.).
- Missing-rate-limit (CWE-770) NOT added: no current rule can see absence of a limiter (only `t2-auth-route-no-middleware`), per the "only if the rules can see them" condition.
- Measurement: see the results section below (filled after the semgrep run).

## Results: measured on new fixtures, rules not tuned

Method: current `rules/semgrep` (all rule dirs, semgrep 1.95.0, image `audit-scanner-semgrep:local`) run with the same container flags as `scripts/run-scanner.sh` (no network, read-only), once per fixture; scored with a throwaway script (not committed) using the harness rule (same file, finding within 3 lines of the labelled line). Two deliberate differences from the harness gate: (1) "detected" counts only a finding from a rule whose own CWE metadata matches the labelled class (a stray js-reflected-xss or route-inventory finding near a path traversal does not count); (2) inventory/reliability rules (`api-route-*`, `t2-rel-*`, `t2-auth-route-no-middleware`) are ignored as noise. N is small; treat as indicative only. Wilson 95% interval for the overall recall 30/88: about 25% to 44%.

New cases: 88 vulnerable (JS 37, TS/TSX 17, Python 34) and 88 safe twins (same counts). 17 classes. 52 of 176 are holdout (29.5%). 17 vulnerable cases are indirect (helper, template string, alias). Dev recall 21/62, holdout recall 9/26 (rules were not tuned, so the gap is not overfitting; it is small-N noise).

| Class (CWE) | Vuln N | Detected | Missed | Safe N | False positives (class-tagged rule fired on safe twin) |
|---|---|---|---|---|---|
| path traversal (22) | 5 | 0 | 5 | 5 | 0 |
| CSRF missing (352) | 4 | 0 | 4 | 4 | 0 |
| XXE (611) | 4 | 0 | 4 | 4 | 0 |
| NoSQL injection (943) | 3 | 0 | 3 | 3 | 0 |
| TLS verify disabled (295) | 5 | 0 | 5 | 5 | 0 |
| weak randomness (338) | 5 | 0 | 5 | 5 | 0 |
| open redirect (601) | 5 | 3 | 2 | 5 | 3 (rule fires on guarded redirects and allow-list lookups) |
| SSRF (918) | 5 | 5 | 0 | 5 | 2 |
| insecure deserialization (502) | 6 | 2 | 4 | 6 | 1 (pickle of a constant file) |
| command injection (78) | 7 | 5 | 2 | 7 | 1 (shlex.quote'd shell=True) |
| prototype pollution (1321) | 4 | 0 | 4 | 4 | 0 |
| eval/exec (95) | 7 | 3 | 4 | 7 | 0 |
| weak password hash (328/916) | 5 | 4 | 1 | 5 | 0 |
| hardcoded crypto key/IV (321) | 5 | 0 | 5 | 5 | 0 |
| JWT none/unverified (347) | 6 | 4 | 2 | 5 | 0 |
| mass assignment (915) | 5 | 0 | 5 | 5 | 0 |
| XSS sinks (79) | 7 | 4 | 3 | 8 | 0 |
| Total | 88 | 30 | 58 | 88 | 7 |

9 of 17 classes have zero recall today: path traversal, CSRF, XXE, NoSQL, TLS verification, weak randomness, prototype pollution, hardcoded crypto key, mass assignment. Indirect variants: 4 of 17 detected (open redirect via template-string helper, SSRF in JS and Python, React `dangerouslySetInnerHTML` via template string); the other 13 (aliased eval/exec/pickle.loads/exec, helper-built paths, tainted helpers for NoSQL/XXE/key/proto) were missed. Direct-variant recall is 26/71.

Caveats and failures:
- Missing rate limit (CWE-770) has no fixtures: no current rule can express absence of a limiter.
- The first safe-flask-notes semgrep run hit per-file Timeouts (6 files) under CPU contention; it was re-run until 0 errors before scoring. Results from any run with timeouts must not be used.
- `fixtures/*;C` empty directories (Windows path mangling by some docker run) break `scripts/validate-fixtures.mjs`; I removed the empty ones but they were recreated during the session (not by my runs, which used MSYS_NO_PATHCONV); whoever runs scripts/run-scanner.sh under Git Bash on Windows recreates them. `infra-meta` and `secrets-corpus` currently fail validation (no ground-truth.json), owned by other tasks.
- The class-tagged filter depends on rule metadata; rules without CWE metadata can never count as detections here.
