# API route extraction rules (module 03, API discovery)

Original rules written by us (Doc 13 section 1 Q2); not copied from any vendor or community pack. They do not find
vulnerabilities. They list the HTTP routes a codebase declares, so the API inventory page can show them.

## What the output is and is not

- **Best-effort.** The list shows routes we could recognise by pattern. It is never "all routes". Routes that are
  registered in ways a pattern cannot see (programmatic registration, route tables loaded from data, plugins from
  other packages, decorators with unusual wrappers) are missing, and the UI says so.
- **Dynamic routes are reported as such.** A path computed at run time (a variable, an f-string, a concatenation,
  a template string with `${...}`) is listed with the path `(dynamic path)` and no parameters. We never print the
  source expression as if it were a path.
- **Unsupported frameworks are "not assessed".** No rule here matches Koa-only apps, Hono, Django, Rails, Spring,
  Go, PHP and so on. When no rule matches anything in a repository the module reports the check as *not assessed*
  (reason: no supported framework found); it never shows an empty list as "no API".
- **The `auth` column is a heuristic about names.** `middleware_detected` means an authentication-looking
  middleware, decorator, guard, dependency or call is near the route. `none_detected` means we saw none, not that
  the endpoint is open. `unknown` means we saw something we cannot classify, or the framework hides it (for example a
  Next.js `middleware.ts`, or a Nest global guard).
- A match is never copied as source text: the adapter reads only rule ids, file, line and captured metavariables.

## Rules

| File | Frameworks | Rules (id prefix `api-route-`) |
|---|---|---|
| `express.yml` | Express and anything with the same call shape (Fastify shorthand, koa-router) | `express-plain`, `express-middleware`, `express-dynamic`, `express-chain`, `express-mount`, `express-mount-middleware`, `express-use-auth`, `js-import-require`, `js-import-es`, `js-framework-import` |
| `fastify.yml` | Fastify | `fastify-route-object`, `fastify-auth-hook`, `fastify-register-prefix` |
| `nestjs.yml` | NestJS decorators | `nest-controller`, `nest-controller-bare`, `nest-method`, `nest-method-root`, `nest-method-dynamic`, `nest-guard-method`, `nest-guard-class`, `nest-global-prefix` |
| `nextjs-app-router.yml` | Next.js app router | `next-handler`, `next-auth-hint` |
| `flask.yml` | Flask (also holds the shared Python import rules) | `flask-route`, `flask-route-methods`, `flask-route-dynamic`, `flask-blueprint-prefix`, `flask-register-prefix`, `flask-register`, `py-auth-decorator`, `flask-before-request-auth`, `py-import-from-as`, `py-import-from`, `py-import-flask`, `py-import-fastapi` |
| `fastapi.yml` | FastAPI (and Flask 2 shortcut decorators `@app.get`) | `fastapi-route`, `fastapi-route-dynamic`, `fastapi-router-prefix`, `fastapi-include-prefix`, `fastapi-include`, `fastapi-depends-auth`, `fastapi-router-auth` |

How the pieces become an endpoint is in `workers/scanners/src/api-routes-adapter.ts` (mount prefixes, imports,
blueprint registration, Next.js URL from the file path, auth hints inside a route's line range).

Known limits of the combination logic (all produce a missing or unprefixed route, never an invented one):
a router mounted through a function call or a non-relative import is not linked; Flask nested blueprints and
FastAPI routers included by a router are not chained; `app.use(path, mw1, mw2, router)` captures only the first
middleware; Express chains `route().a().b().c().d()` deeper than three verbs are cut; Next.js `pages/api` (pages
router) and `export { GET } from ...` re-exports are not recognised.

## Using the rules

They are meant to run **on their own**, not inside the AppSec scan:

- Module 03 mounts `rules/semgrep/api-routes` at `/rules` of the existing semgrep image (same entrypoint, output
  `/out/semgrep.json`). No image change is needed.
- The AppSec scan (module 01) mounts all of `rules/semgrep`, which would include this folder. Every rule here has
  severity INFO and `metadata.purpose: inventory`, and the AppSec adapter must skip ids starting `api-route-`
  (see `phase2/integration/c1-rules-api-routes.md`).

## Tests (written, NOT run)

`tests/api-routes/<rule-file-name>.<ext>` per rule file, with `// ruleid:` / `// ok:` (`# ruleid:` in Python)
annotations. Run (after integration, with semgrep available):

    semgrep --test --config rules/semgrep/api-routes rules/semgrep/tests/api-routes

Open questions that this first run must settle (each is also stated next to the rule in a comment):

1. Whether `abstract_content` of a string metavariable includes the quotes (the adapter accepts both).
2. Decorator patterns (Python and NestJS) when other decorators are stacked, and the first line of the reported range.
3. Negative lookahead in `metavariable-regex` (used by the `*-dynamic` rules).
4. `import ... from $PKG` / `import $NAME from $MOD` with a metavariable in the module position.
5. Whether `# ruleid: a, b` (two rules on one line) is accepted.
6. Whether object-literal patterns match properties in any order (the Fastify rules list both orders).

Where the real run disagrees with a test annotation, fix the annotation or the rule, then record the result here.
`tests/api-routes/fixture-routes.json` lists the routes that really exist in the six fixtures (read from source) for
the accuracy harness.
