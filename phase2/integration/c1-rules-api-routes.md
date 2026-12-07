# c1-rules-api-routes (workstream C, module 03 route extraction)

## Staged files (copy from `phase2/` to the same path in the repo)
- `rules/semgrep/api-routes/{express,fastify,nestjs,nextjs-app-router,flask,fastapi}.yml`, `README.md`
- `rules/semgrep/tests/api-routes/{express.js,fastify.js,nestjs.ts,nextjs-app-router.ts,flask.py,fastapi.py}`, `fixture-routes.json`
- `workers/scanners/src/api-routes-adapter.ts`, `api-routes-adapter.test.ts`
- `workers/scanners/samples/api-routes-raw-output.json` (hand-written, NOT a real semgrep capture)

## Edits to LIVE files (not done by me)
1. `workers/scanners/src/index.ts`: add
   `export { apiRoutesAdapter, parseApiRoutes, API_ROUTES_SCANNER_NAME, API_ROUTES_ENDPOINT_CAP, DYNAMIC_PATH_LABEL, NO_AUTH_RULE_ID } from './api-routes-adapter.js';`
   `export type { ExtractedEndpoint, ApiRoutesExtraction, ApiAuthHeuristic } from './api-routes-adapter.js';`
   and (optional) register `[apiRoutesAdapter.name]: apiRoutesAdapter` in `adapters` (import it first).
2. **MUST DO, otherwise module 01 gets noise:** the AppSec runner mounts all of `rules/semgrep` (`DEFAULT_RULES_DIR = './rules/semgrep'`,
   `--config /rules`), so it will also run the inventory rules (severity INFO -> `low` findings). In
   `workers/scanners/semgrep/src/adapter.ts` `parse()`, skip a result whose last `check_id` segment starts with `api-route-`
   (right after the `!r.check_id || !r.path` guard):
   `if ((r.check_id.split('.').pop() ?? '').startsWith('api-route-')) continue;`
   (add one test with a result `...api-route-express-plain`). Optional speed-up: have the AppSec run use `/rules/js-ts` and `/rules/python` only.
3. `workers/scanners/tsconfig.json`: no change needed (`src/**/*.ts` already included); the adapter imports `../semgrep/src/adapter.js` (`relativizePath`) and `./paths.js`.
4. `workers/scanners/semgrep/README.md` (optional): note the second use of the image.

## How the runner (owner c3) uses it
- Run the existing semgrep image with the rules mount pointing at `rules/semgrep/api-routes` (container `/rules`), target `/scan`, output dir `/out`; same sandbox flags as module 01 (no network, read-only root, non-root). Output file `/out/semgrep.json`. No Dockerfile change.
- Call `parseApiRoutes(rawJson, { targetRoot })` (NOT `apiRoutesAdapter.parse`, which returns findings only). It returns `{ endpoints, findings, frameworks, dynamicCount, unresolvedMounts, truncated, scannerVersion }`.
  - POST `endpoints` (drop `dynamic`; it is not in ApiEndpointDto; `id` is server-assigned) to `/v1/internal/audits/:id/api-inventory`; already capped at 5000, unique on (method, path, file, line) which matches the 0018 unique key.
  - POST `findings` through the normal findings endpoint (module '03', ruleId `api-route-no-auth-detected`, scanner `semgrep-api-routes`). They carry no evidence/raw.
- Outcome mapping (my recommendation, runner/API decide): `frameworks` empty AND no endpoints -> check `api_inventory` = `not_assessed`, reason "no supported framework found"; semgrep error/timeout -> `error`; otherwise `passed`-style "completed" with the count, shown as best-effort, never as "no API" or "secure". Show `dynamicCount` and `unresolvedMounts` as a note ("N routes with computed paths", "N router mounts could not be linked, some prefixes may be missing").
- `scannerVersion` for the check record: semgrep `version` field.

## Contract facts other parts must know
- Endpoint `framework` values: `express`, `fastify`, `node-router` (Express-like call shape, framework import not seen in that file), `nestjs`, `nextjs`, `flask`, `fastapi`, `python-router` (shortcut decorator, no Flask/FastAPI import seen).
- `method` is an HTTP verb or `ALL` (any method, or a `methods=` value that could not be read). Dynamic paths are the literal text `(dynamic path)`; the web should render them as "path computed at run time".
- `auth`: `middleware_detected` = auth-looking name seen (middleware, decorator, guard, Depends, in-handler call); `none_detected` = none seen (Express, Fastify, Flask, FastAPI only); `unknown` = Next.js/Nest without a hit, unclassifiable middleware, dynamic/chain routes. Heuristic everywhere; the UI must say so.
- The only finding: `api-route-no-auth-detected`, severity `low` (PUT/PATCH/DELETE) or `info` (POST/ALL), confidence `potential`, CWE-306. Never raised for dynamic paths or for path segments login/register/signup/logout/token/callback/webhook/health/ping/forgot/oauth/password reset. Title and description say "heuristic". Nothing is raised for GET.
- No env vars, npm dependencies, migrations, scopes, menu links or main.ts changes come from this part. `IMPLEMENTED_MODULES`/`MODULE_CHECKS` for '03' are workstream C's `checks-phase2-c.ts` (`MODULE_CHECKS_PHASE2_C`).
- CI: add a job `semgrep --test --config rules/semgrep/api-routes rules/semgrep/tests/api-routes` next to the existing rules test job, after the first real run settled the open questions in the README (annotation line shifts for decorators are likely).

## Unverified (nothing has been run)
Semgrep pattern behaviour for decorators, lookahead regexes, `import ... from $PKG`, object-literal property order, `ruleid: a, b` annotations, and the exact `abstract_content` text are listed in `rules/semgrep/api-routes/README.md`. The sample JSON is hand-written from the documented semgrep output shape and the fixture source; replace it with a captured run, then re-check `api-routes-adapter.test.ts` (its expected list is derived from the fixtures' real routes).

## Live files read and relied on
`rules/semgrep/README.md`, `rules/semgrep/js-ts/js-open-redirect.yml` and `tests/js-ts/js-open-redirect.ts` (rule/test style); `workers/scanners/src/{index,paths}.ts`; `workers/scanners/semgrep/{Dockerfile,README.md,src/adapter.ts,src/adapter.test.ts,samples/raw-output.json}`; `packages/shared/src/finding.ts` (NormalizedFinding, ScannerAdapter, `ModuleId = string`); `workers/audit-worker/src/runners/appsec.ts` (how rules are mounted); fixtures `safe|vuln-{express-shop,flask-notes,next-blog}` source; `phase2/integration/c2-db-api-inventory.md` (0018 unique key).
