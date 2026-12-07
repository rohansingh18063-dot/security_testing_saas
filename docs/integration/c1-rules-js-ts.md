# c1 Semgrep JS/TS rules (workstream C)

Files: `rules/semgrep/js-ts/*.yml` (12 rules, one per file, file name = rule id), `rules/semgrep/tests/js-ts/<rule-id>.(js|ts|tsx)`, README table in `rules/semgrep/README.md`.

## What the integrators must do
- Shared exports, Nest modules, env vars, npm deps, runner registrations, web links, IMPLEMENTED_MODULES: none.
- Scanner mount: the existing run mounts `rules/semgrep/` at `/rules` and runs `--config /rules`, which loads `js-ts/*.yml` recursively. The `tests/` folder holds only .js/.ts/.tsx files, which Semgrep ignores as configs. No change needed.
- Rule ids become `check_id` like `rules.js-ts.js-sql-injection-concat`; the adapter uses the last dot segment as the title, so ids read fine. Confirm the exact prefix on the first real run.
- Duplicate: `starter.yml` rule `hardcoded-jwt-secret` overlaps `js-jwt-hardcoded-secret`. Remove the JS rule from starter.yml (or the file) once the new rules pass, to avoid two findings for one line (the findings engine fingerprints by rule id, so they would not dedupe).
- CI (optional, owner of workflows decides): `semgrep --test --config rules/semgrep/js-ts rules/semgrep/tests/js-ts`. Semgrep pairs test files to rule files by base name, which is why each rule has its own file named like its id.
- Tooling excludes: add `rules/semgrep/tests/**` to the eslint ignores and `.prettierignore`, and make sure no tsconfig `include` picks up the `.ts/.tsx` test files (they carry `// @ts-nocheck` but reference undeclared names).

## Not verified (nothing was run; all from knowledge)
- Annotation convention: `// ruleid: <id>`, `// ok: <id>` on the line before the target line. `todoruleid` / `todook` also exist; not used. A test is matched by the line where the finding starts (the sink line for taint rules).
- Test pairing and the `--test --config <rules> <tests>` invocation form.
- JSX attribute patterns (`<$EL ... dangerouslySetInnerHTML={{ __html: $X }} ... />`, both self-closing and with-children forms).
- Taint through destructuring (`const { feedUrl } = await req.json()`, `const { searchParams } = new URL(...)`).
- Negative lookahead in `metavariable-regex` (used in react, redirect, ssrf, cookies), and `\x27` as a quote in those regexes.
- `pattern-not-inside` with `if (<... $ALLOW.has(...) ...>) { return ...; } ...` as an allow-list guard heuristic; ternary sanitizers (`$ALLOW.has($X) ? $X : $DEFAULT`).
- Constant propagation making `exec(CONST)`, `eval(CONST)`, `jwt.sign(p, CONST)` behave like a literal.
- `paths.exclude` globs (`*.test.*`, `**/test/**`) apply to the scan root as mounted at `/scan`.
- If any rule fails to load, Semgrep reports a config error for the whole `--config` run; fix by running `semgrep --validate --config rules/semgrep/js-ts`.

## Known limits to expect in accuracy results
- Taint sources are request-shaped names only (`req`/`request` with `.query/.body/.params/.json()`, and `*.searchParams.get(...)`). Values read from other places (headers, cookies, database) are not tainted.
- `js-react-dangerously-set-inner-html` treats SCREAMING_CASE identifiers as constants; a mutable value with such a name would be missed. It cannot see sanitizing done in an earlier line (use `DOMPurify.sanitize(...)` inline to be quiet).
- Allow-list guard heuristics (redirect, ssrf) do not check the checked variable is the one reaching the sink.
- `js-command-injection-exec`: a bare `exec(...)` is assumed to be child_process.
- `js-weak-password-hash` and `js-insecure-cookie-flags` rely on names (password, session/sid/token/auth) as the filter.
- Fixture mapping: VX-004, VN-005 sql; VX-005 xss; VX-006 exec; VX-007 eval; VN-004 react; VN-006 redirect; VN-008 ssrf. Safe-twin look-alikes SX-LA-003/004/006/007 and SN-LA-004..009 are covered by ok cases. VN-007 (admin route without authorization) and missing headers are intentionally not rules.
- `js-jwt-hardcoded-secret` fires on the `jwt.sign` call line, not the constant line; module 06 (gitleaks) owns the constant itself. In vuln-express-shop the secret sits in `config.jwtSecret`, so this rule will not fire there.
- `js-dom-xss-innerhtml` has no fixture; its accuracy is covered only by its rule test.
