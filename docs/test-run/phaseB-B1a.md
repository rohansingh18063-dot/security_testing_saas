# B1a progress (JS/TS AppSec rules)
- baseline measured (dev only, JS/TS fixtures, class-strict): see below.
- Baseline (dev only, JS/TS fixtures, class-strict = finding within 3 lines AND CWE matches the labelled class): 12 of 38 dev vulnerable cases, 6 false positives on dev safe twins (5 from js-reflected-xss-response, 1 from js-open-redirect).
- 9 new rule files written from the vulnerability class (path traversal, CSRF, XXE, NoSQL, TLS, weak randomness, prototype pollution x2, hardcoded crypto key, mass assignment) with own-snippet tests. semgrep --test for js-ts: 22 of 22 pass.
- Added rules for the other classes (insecure deserialization, JWT none/unverified, innerHTML assignment, zip slip, express.static root), extended eval (alias), weak password hash (plain SHA-2), reflected XSS and open redirect (sanitizers for file/network/crypto results, constant table lookups, host compare). semgrep --test js-ts: 28 of 28 pass.
- scanners 141 pass, audit-worker 890 pass (4 skipped), unchanged from baseline.
- Dev measurement (JS/TS fixtures, own driver: js-ts rules only, class-strict scoring): 12/38 recall and 12/18 precision before; 38/38 recall and 38/39 precision after (1 FP: js-csrf-missing on a state-changing safe route, see report).
- Disclosure: after the dev run I printed per-split counts from the harness report.json, which also showed holdout aggregate counts (tp/fn only, no case content). No rule was changed after that.
- Holdout, run once at the end (final rules): class-strict recall 15/16, precision 15/18 (3 FP on holdout safe twins: js-csrf-missing, js-open-redirect, js-ssrf-request-data). Before: recall 5/16, 5/9.
