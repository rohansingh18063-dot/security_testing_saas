# Ground-truth additions for the T2 modules (02, 11, 19, 20, 12)

Status: proposal. Live fixtures (`fixtures/*/ground-truth.json`) were NOT edited. Line numbers below were read from the
live fixture files on the day of writing; re-check them if a fixture changes. Rules are written but have not been
run (`semgrep --test` first, then the accuracy harness).

## How to read this

- `confirmed: false` means "a human has to check this", the same meaning as in the existing files. Every T2 route and
  ownership rule is a HYPOTHESIS (`metadata.hypothesis: true`): the runner reports it as "Possible: ..." with
  `potential` confidence and low severity. A hit on a hypothesis is a true positive for the accuracy harness only if the
  fixture really lacks the control; it is not proof of an exploit.
- Module 12 and 19 findings do not exist in any current fixture. Rule-level truth for those lives in each rule's own
  test file (`tests/*.js|py` next to the rules, `ruleid:` / `ok:` markers).

## Additions to existing fixtures (JSON shape of `fixtures/vuln-express-shop/ground-truth.json`)

`vuln-express-shop`:

```json
{ "id": "VX-T2-001", "moduleId": "02", "category": "route-without-visible-auth", "cwe": ["CWE-306"], "file": "src/routes/admin.js", "line": 17, "severity": "low", "confirmed": false, "notes": "POST /discount (data-changing, admin function) registered with no auth middleware beside it. Hypothesis rule t2-auth-route-no-middleware. app.js was not checked for a global middleware." }
```

Look-alike (must NOT be flagged), same file `src/services/notify.js` line 9:
`console.log('[notify]', message, GITHUB_TOKEN.length)` logs the token LENGTH, not the token. `t2-errors-secret-in-log`
must stay silent (it matches names, and `GITHUB_TOKEN.length` is a member access whose property is `length`).
Note the same line IS a module 06 concern only through the token literal elsewhere (VX-002), not through this log call.

`admin.js:9` (`router.get('/ping', ...)`) is a GET: `t2-auth-route-no-middleware` must not flag it (it only looks at
POST/PUT/PATCH/DELETE).

`vuln-flask-notes`:

```json
{ "id": "VF-T2-001", "moduleId": "02", "category": "route-without-visible-auth", "cwe": ["CWE-306"], "file": "app.py", "line": 27, "severity": "low", "confirmed": false, "notes": "POST /notes creates a note with no @login_required; the user comes from session.get('user', '') which silently becomes an empty string. Hypothesis rule t2-py-auth-flask-route-no-login." }
```

Not flagged on purpose: `auth.py` `POST /register` and `POST /login` (public by design, skipped by the path filter).

## New fixture content recommended (one small fixture per module family; integrator decides names)

Suggested fixtures `vuln-t2-node` and `vuln-t2-python`, each with a `safe-` twin that fixes the same spots. Each seeded
issue needs one entry with file and line; each fixed twin spot goes in `lookAlikes`.

| Module | Seed (vulnerable twin) | Fixed twin (look-alike, must not be flagged) | Rule |
|---|---|---|---|
| 02 | `jwt.verify(t, k, { algorithms: ["HS256", "none"] })` | `algorithms: ["HS256"]` | t2-auth-jwt-alg-none |
| 02 | `jwt.verify(t, k, { ignoreExpiration: true })` | default options | t2-auth-jwt-ignore-expiration |
| 02 | `bcrypt.hash(pw, 4)` | `bcrypt.hash(pw, 12)` | t2-auth-bcrypt-low-cost |
| 02 | `cors({ origin: true, credentials: true })` | explicit origin list | t2-auth-cors-credentials-any-origin |
| 02 | `Order.findById(req.params.id)` with no `req.user` in the handler (hypothesis) | owner compared to `req.user.id` | t2-auth-idor-shaped-lookup |
| 02 py | `jwt.decode(t, options={"verify_signature": False})` | `algorithms=["HS256"]` | t2-py-auth-jwt-no-verify |
| 11 | `catch (e) {}` around a database call | catch that logs `e.message` | t2-errors-empty-catch |
| 11 | `res.status(500).send(err.stack)` | generic message | t2-errors-stack-to-client |
| 11 | `logger.info("login", password)` | `logger.info("login", user.id)` | t2-errors-secret-in-log |
| 11 py | `except: pass` | `except ValueError: logger.warning(...)` | t2-py-errors-except-pass |
| 19 | `axios.get(url)` (no timeout) | `axios.get(url, { timeout: 3000 })` | t2-rel-axios-no-timeout |
| 19 | `stripe.paymentIntents.create(p)` | with `{ idempotencyKey }` | t2-rel-stripe-no-idempotency-key |
| 19 py | `requests.get(url)` | `requests.get(url, timeout=5)` | t2-py-rel-requests-no-timeout |
| 20 | `eval(completion.choices[0].message.content)` | no execution of model output | t2-ai-llm-output-to-code-exec |
| 20 | `process.env.NEXT_PUBLIC_OPENAI_API_KEY` | server-only `OPENAI_API_KEY` | t2-ai-api-key-in-browser-env |
| 20 | `{ role: "system", content: \`You are ${req.body.persona}\` }` (hypothesis) | constant system prompt | t2-ai-user-input-in-system-prompt |
| 12 | `it.only(...)` committed | no `.only` | t2-test-focused-only |
| 12 | `it.skip(...)`, `it("x", () => {})` | real tests | t2-test-skipped, t2-test-empty-body |
| 12 | a repo with sources and no test file | a repo with a test file | t2-test-none-found |

Fixture design rules (same as the existing fixtures): fake secrets only, fake provider calls only (the AI rules read
SDK call SHAPES, they never need a real key or network), nothing runnable against the internet.

## What the harness should measure for T2

- Per rule: recall on the seeded spot, and zero hits on the look-alike. The rule test files already assert this for
  isolated snippets; the fixtures check it inside realistic files.
- Hypothesis rules are reported separately: precision is expected to be low and is not a release gate; the gate is
  that they never exceed `low` severity and never show confidence above `potential`.
- Language honesty: a Go-only or Java-only fixture must give module outcome `not_assessed` with reason code
  `language_not_supported`, and a mixed JS plus Go fixture with zero findings must NOT end as `passed`
  (`partial_language_coverage`).
- Module 12 coverage import: a fixture with a committed `coverage/lcov.info` must show the figure labelled as reported
  by the repository (`verified: false`), and a fixture without one must show `no_coverage_report`.

## Known rule limits (documented, not hidden)

- Route and IDOR rules cannot see a global `app.use(auth)` or a service-layer ownership check: leads only.
- "No assertion" cannot see assertions inside helper functions in other files (helper names `check*`, `verify*`,
  `validate*`, `ensure*` are assumed to assert: a guess).
- Taint rules for module 20 follow data flow inside one function or file as semgrep's engine does; model output passed
  through other files before reaching a sink is missed. Absence of a finding is not proof the LLM output is handled safely.
- Prompt injection through retrieved documents (RAG) and tool-call argument validation are NOT covered by the static
  rules; module 20 says so in its scope text and never reports "secure".
