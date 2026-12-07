# c2-rules-python (workstream C2): Python Semgrep rules

Files: `rules/semgrep/python/*.yml` (9 rules, one per file, ids prefixed `audit-py-`) and `rules/semgrep/tests/python/<same-basename>.py` (ruleid:/ok: annotated). All rules written from scratch; metadata has `cwe` (array of "CWE-n: name"), `owasp`, `confidence`, `category`.

| file | rule id | confidence |
|---|---|---|
| sql-injection | audit-py-sql-injection-formatted | HIGH |
| ssti | audit-py-flask-ssti-request-data | HIGH |
| unsafe-pickle | audit-py-unsafe-pickle-load | HIGH |
| unsafe-yaml-load | audit-py-unsafe-yaml-load | MEDIUM |
| flask-debug | audit-py-flask-debug-enabled | HIGH |
| weak-password-hash | audit-py-weak-hash-password | MEDIUM |
| subprocess-shell | audit-py-shell-true-nonconstant | MEDIUM |
| hardcoded-secret-key | audit-py-hardcoded-secret-key | HIGH |
| ssrf-requests | audit-py-ssrf-requests-request-data | HIGH |

## Integrator actions
- Shared files, env vars, npm deps, Nest modules, registrations: none.
- The appsec runner mounts `rules/semgrep` read-only at `/rules`; make sure it points Semgrep at the directory (recursive) so `python/` is included, and that `tests/` is excluded from scans (e.g. `--exclude tests`) so the deliberately vulnerable test files are not reported as findings.
- `rules/semgrep/starter.yml` has `flask-debug-true`, which fires on the same line as `audit-py-flask-debug-enabled`. Remove the python rule from the starter (or retire the file) to avoid double findings. Different rule ids give different fingerprints.
- CI/accuracy: run `semgrep --test` against the rules and tests. Files share a basename; whether `--test` pairs files across the two directories in the installed Semgrep version is UNVERIFIED. If not, pass the directories as the harness documents or copy each pair together at test time.

## Things another part must know (unverified, nothing was run)
- Taint-mode findings (SQL injection, SSTI, SSRF) are reported on the sink line. For `fixtures/vuln-flask-notes` VF-004 the truth line is 27 (f-string) but the finding lands on line 28 (`conn.execute(query)`); the accuracy harness needs a +-2 line tolerance or a module-01 file-level match.
- The f-string pattern `f"...{$X}..."` and `focus-metavariable` in taint sinks were written from memory of Semgrep syntax; confirm on first run.
- `audit-py-hardcoded-secret-key` also fires on `fixtures/vuln-flask-notes/config.py:4` (module 06 ground truth VF-001, not listed under module 01). Expect a module-01 duplicate of a secrets finding, so either accept it in the harness or drop module-01 matching for that rule. It does not fire on app.py:12 (`config.SECRET_KEY` is not a literal).
- Expected fixture hits: vuln app.py:36 (SSTI), 42 (pickle), 48 (debug), auth.py:12 (md5), db.py:28 (SQLi). Expected on safe-flask-notes: none (SF-002, 003, 005, 006, 007 are covered by ok-cases).
- Known limits: constant-only concatenation assigned to a variable inside the same function (`q = "a" + COLS`) is reported by the SQL rule; triple-quoted constant shell commands are reported; password-hash detection is a name heuristic; taint is intraprocedural.
