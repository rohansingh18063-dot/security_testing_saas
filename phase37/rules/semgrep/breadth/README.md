# Breadth rule packs (Phase 6, T2 breadth)

Java/Spring and Go packs for modules 02 (AuthN/Z), 11 (Errors and logging) and 19 (Reliability). Same rules as the
rest of `rules/semgrep`: **our own**, never copied from vendor or community packs; mounted read-only at `/rules`,
never fetched at scan time; one rule per file, file name = rule id; fixtures in `tests/<lang>/<rule-id>.<ext>` with
at least 2 flagged (`// ruleid:`) and 2 not-flagged (`// ok:`) cases.

**Status: written, NOT run.** TODO(pin on first install): run
`semgrep --validate --config rules/semgrep/breadth` and, per language,
`semgrep --test --config rules/semgrep/breadth/java rules/semgrep/breadth/tests/java` (same for `go`). Rules marked
"least certain" inside their YAML (exception handler form, Go composite-literal ellipsis, gin/echo shapes) are the
first to adjust if validation complains. A rule that cannot be made to pass its fixtures is removed, not loosened.

The `module` in each rule's `metadata` is documentation only: the worker decides the module from the rule id with
`workers/audit-worker/src/runners/breadth/breadth-rules.ts`, and `breadth-rules.test.ts` keeps the two in step.

| Rule id | Module | Language | What it flags | CWE | Severity | Confidence |
|---|---|---|---|---|---|---|
| `audit-java-spring-csrf-disabled` | 02 | Java | `http.csrf().disable()` and lambda/method-ref forms | CWE-352 | WARNING | MEDIUM |
| `audit-java-spring-permit-all-any-request` | 02 | Java | `anyRequest().permitAll()` | CWE-862 | WARNING | MEDIUM |
| `audit-java-spring-noop-password-encoder` | 02 | Java | `NoOpPasswordEncoder` | CWE-256, CWE-916 | ERROR | HIGH |
| `audit-java-jwt-hardcoded-key` | 02 | Java | signing key literal in jjwt / java-jwt calls | CWE-798 | ERROR | HIGH |
| `audit-java-weak-hash-md5-sha1` | 02 | Java | MD5 / SHA-1 digests | CWE-327, CWE-328 | WARNING | LOW |
| `audit-go-jwt-hardcoded-secret` | 02 | Go | `SignedString([]byte("..."))`, `hmac.New(h, []byte("..."))` | CWE-798 | ERROR | HIGH |
| `audit-go-insecure-cookie-flags` | 02 | Go | `http.Cookie{Secure: false}` / `HttpOnly: false` | CWE-614, CWE-1004 | WARNING | MEDIUM |
| `audit-go-weak-hash-password` | 02 | Go | `md5.Sum` / `sha1.Sum` of a password-named value | CWE-327, CWE-916 | WARNING | MEDIUM |
| `audit-java-print-stack-trace` | 11 | Java | `e.printStackTrace()` | CWE-209, CWE-778 | INFO | MEDIUM |
| `audit-java-exception-message-in-response` | 11 | Java | exception message in a Spring response body | CWE-209 | WARNING | MEDIUM |
| `audit-java-log-sensitive-variable` | 11 | Java | credential-named variable passed to a logger | CWE-532 | WARNING | MEDIUM |
| `audit-go-error-detail-to-client` | 11 | Go | `err.Error()` written to the HTTP response | CWE-209 | WARNING | MEDIUM |
| `audit-go-log-sensitive-variable` | 11 | Go | credential-named value passed to a logger | CWE-532 | WARNING | MEDIUM |
| `audit-java-empty-catch-block` | 19 | Java | catch block with no statements | CWE-390 | WARNING | HIGH |
| `audit-java-resttemplate-no-timeout` | 19 | Java | `new RestTemplate()` | CWE-400, CWE-1088 | WARNING | MEDIUM |
| `audit-go-http-server-no-timeouts` | 19 | Go | `http.ListenAndServe`, `http.Server{}` without timeouts | CWE-400 | WARNING | MEDIUM |
| `audit-go-http-client-no-timeout` | 19 | Go | `http.Get/Post/Head`, `http.Client{}` without Timeout | CWE-400, CWE-1088 | WARNING | MEDIUM |

Deliberately not rules: whether an endpoint is missing an authorization annotation, `@PreAuthorize` coverage, TLS
verification being skipped (needs a decision on which module owns it), and anything that needs data-flow across
files. Those stay with the route-graph work of module 02 and are never reported as "checked".

All Java rules skip `src/test/`, `*Test.java`, `*Tests.java`, `*IT.java`; all Go rules skip `*_test.go` and `testdata/`.

## Python coverage for modules 09 and 10 (notes, no code in this change)

Today `workers/audit-worker/src/runners/quality/shared-run.ts` answers `not_assessed` / `language_not_supported` for
a Python-only project, which is honest and stays correct until a Python analyser exists. Notes for the owner of
09/10 (nothing here changes that behaviour):

- 09 (code quality): a Python adapter would run a metrics tool in the existing no-network scanner container.
  Candidates: `radon` (cyclomatic complexity, maintainability index), `ruff` (lint, dead imports), `vulture`
  (unused code). TODO(pin on first install): none of these is verified against this repo; flags and JSON output
  shapes must be checked when the image is built. Duplicate-code detection (`jscpd` supports Python) could reuse
  the JS/TS path.
- 10 (architecture): import-graph checks need a Python import-graph tool (for example `import-linter`, or the
  worker's own AST-free import regex like the JS fallback). Layer rules need configuration from the project, so
  without a config the module must report the check as `not_assessed`, never `passed`.
- Until then the report keeps listing 09/10 under "Modules not assessed" for Python-only projects.
