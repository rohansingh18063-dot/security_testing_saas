# Semgrep rules

Our own JS/TS and Python rules go here in Sprint 8 (about 15-20 rules).

Requirements for every rule:
- Each rule has a **positive fixture** (code it must flag) and a **negative fixture** (look-alike code it must not flag). The accuracy harness measures both.
- **Licence: our own.** Rules are written by us and are never copied from vendor or community rule packs (Doc 13 section 1, Q2).
- Rule `metadata` should include `cwe` and `confidence` (HIGH/MEDIUM/LOW); the adapter reads both.
- Rules are mounted read-only into the scanner container at `/rules`. They are never fetched from the network at scan time.

`starter.yml` is now only a comment. Its two Sprint-0 example rules (`hardcoded-jwt-secret`, `flask-debug-true`) were removed after `semgrep --test` passed, because `js-jwt-hardcoded-secret` and `audit-py-flask-debug-enabled` cover the same cases. The file is kept so existing mounts and paths do not change.

## JavaScript / TypeScript rules (`js-ts/`, one rule per file, file name = rule id)

Tests are in `tests/js-ts/<rule-id>.(js|ts|tsx)` with at least 2 flagged and 2 not-flagged cases each. They use Semgrep's annotation comments: `// ruleid: <rule-id>` before a line that must be flagged and `// ok: <rule-id>` before a line that must not be (the comment applies to the next line). Run with `semgrep --test --config rules/semgrep/js-ts rules/semgrep/tests/js-ts` (not run yet; see docs/integration/c1-rules-js-ts.md).

| Rule id | What it flags | CWE | Severity | Confidence |
|---|---|---|---|---|
| `js-sql-injection-concat` | Request data in the SQL text of a query call (taint) | CWE-89 | ERROR | HIGH |
| `js-reflected-xss-response` | Request data in `res.send/write/end` without escaping (taint) | CWE-79 | WARNING | HIGH |
| `js-react-dangerously-set-inner-html` | `dangerouslySetInnerHTML` with a non-constant, unsanitized value | CWE-79 | ERROR | MEDIUM |
| `js-command-injection-exec` | `exec` / `execSync` with a non-constant command | CWE-78 | ERROR | HIGH |
| `js-code-injection-eval` | `eval` with a non-constant | CWE-95 | ERROR | HIGH |
| `js-code-injection-new-function` | `new Function` with a non-constant body | CWE-95 | ERROR | HIGH |
| `js-open-redirect` | Request data as a redirect target, no allow-list (taint) | CWE-601 | WARNING | MEDIUM |
| `js-ssrf-request-data` | Request data as the URL of fetch / axios / got / http(s) (taint) | CWE-918 | ERROR | MEDIUM |
| `js-jwt-hardcoded-secret` | `jwt.sign` / `jwt.verify` with a literal secret | CWE-798 | ERROR | HIGH |
| `js-weak-password-hash` | MD5 / SHA-1 applied to a password-named value | CWE-327, CWE-916 | WARNING | MEDIUM |
| `js-insecure-cookie-flags` | `httpOnly: false`, `secure: false`, or a login cookie without HttpOnly | CWE-1004, CWE-614 | WARNING | MEDIUM |
| `js-dom-xss-innerhtml` | URL hash/search/referrer written with innerHTML, document.write (taint) | CWE-79 | WARNING | MEDIUM |

Deliberately not rules (too noisy or not decidable by pattern): missing security headers, and routes without an authorization check.
All JS/TS rules skip `*.test.*`, `*.spec.*`, `__tests__/` and `test/` paths.
