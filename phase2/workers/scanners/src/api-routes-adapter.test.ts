// Tests for the API route extraction adapter (module 03). Written, not run (build phase: nothing is executed).
// Uses vitest's test() with node:assert, like the other scanner adapter tests.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  apiRoutesAdapter,
  parseApiRoutes,
  literal,
  joinUrl,
  extractParams,
  nextPathFromFile,
  API_ROUTES_ENDPOINT_CAP,
  DYNAMIC_PATH_LABEL,
  NO_AUTH_RULE_ID,
} from './api-routes-adapter.js';

const samplePath = fileURLToPath(new URL('../samples/api-routes-raw-output.json', import.meta.url));
const raw = readFileSync(samplePath, 'utf8');
const ctx = { targetRoot: '/tmp/audit-123/extracted' };

/** Build one synthetic semgrep result. `mv` maps metavariable names to source text. */
function res(rule: string, path: string, start: number, mv: Record<string, string> = {}, end = start) {
  const metavars: Record<string, { abstract_content: string }> = {};
  for (const [k, v] of Object.entries(mv)) metavars[k] = { abstract_content: v };
  return { check_id: `rules.semgrep.api-routes.${rule}`, path: `/scan/${path}`, start: { line: start }, end: { line: end }, extra: { metavars } };
}
const run = (results: object[]) => parseApiRoutes({ version: '1.95.0', results }, ctx);
const row = (e: { method: string; path: string; file: string; line: number; auth: string }) =>
  `${e.method} ${e.path} ${e.file}:${e.line} ${e.auth}`;

test('adapter identity', () => {
  assert.equal(apiRoutesAdapter.name, 'semgrep-api-routes');
  assert.equal(apiRoutesAdapter.moduleId, '03');
});

// Ground truth: the real routes of fixtures/safe-express-shop, safe-flask-notes and safe-next-blog (read from the
// fixture source), plus the synthetic Nest and FastAPI parts of the sample.
const EXPECTED = [
  // FastAPI (synthetic): router prefix /items + include_router prefix /v1 from another file
  'GET /v1/items/{item_id} api/items.py:7 none_detected',
  'DELETE /v1/items/{item_id:int} api/items.py:12 none_detected',
  'PUT /v1/items/{item_id} api/items.py:18 middleware_detected',
  `POST ${DYNAMIC_PATH_LABEL} api/items.py:24 none_detected`,
  // Express: safe-express-shop (mounts /products /admin /auth resolved through the require() lines)
  'GET / app.js:12 none_detected',
  'GET /admin/ping src/routes/admin.js:10 none_detected',
  'POST /admin/discount src/routes/admin.js:23 none_detected',
  'GET /auth/login src/routes/auth.js:8 none_detected',
  'POST /auth/login src/routes/auth.js:16 none_detected',
  'GET /products src/routes/products.js:17 none_detected',
  'GET /products/search src/routes/products.js:25 none_detected',
  'GET /products/notfound src/routes/products.js:34 none_detected',
  // Flask: safe-flask-notes (blueprint imported as "auth_bp" and registered without a prefix)
  'GET / app.py:21 none_detected',
  'GET /notes app.py:26 none_detected',
  'POST /notes app.py:34 none_detected',
  'GET /greet app.py:40 none_detected',
  'GET /prefs app.py:46 none_detected',
  'POST /register auth.py:18 none_detected',
  'POST /login auth.py:31 none_detected',
  // Next.js: safe-next-blog (URL from the file path; in-handler getSession() call seen on the admin DELETE)
  'DELETE /api/admin/posts/[id] app/api/admin/posts/[id]/route.ts:5 middleware_detected',
  'GET /api/login app/api/login/route.ts:17 unknown',
  'POST /api/login app/api/login/route.ts:25 unknown',
  'GET /api/posts app/api/posts/route.ts:8 unknown',
  'POST /api/posts app/api/posts/route.ts:17 unknown',
  // NestJS (synthetic): global prefix "api" + controller "users"; guard on invite only; dynamic path kept as such
  'GET /api/users src/users/users.controller.ts:6 unknown',
  'GET /api/users/:id src/users/users.controller.ts:11 unknown',
  'POST /api/users/invite src/users/users.controller.ts:17 middleware_detected',
  'DELETE /api/users/:id src/users/users.controller.ts:22 unknown',
  `PUT ${DYNAMIC_PATH_LABEL} src/users/users.controller.ts:27 unknown`,
];

test('endpoints of the sample match the fixture ground truth (string and object input)', () => {
  for (const input of [raw, JSON.parse(raw)]) {
    const out = parseApiRoutes(input, ctx);
    assert.deepEqual(out.endpoints.map(row).sort(), [...EXPECTED].sort());
  }
});

test('ignores results of rules that are not api-route rules, and exported GET outside route files', () => {
  const out = parseApiRoutes(raw, ctx);
  assert.equal(out.endpoints.some((e) => e.file === 'lib/helpers.ts'), false);
  assert.equal(out.endpoints.length, EXPECTED.length);
});

test('stats: frameworks, dynamic count, nothing truncated or unresolved', () => {
  const out = parseApiRoutes(raw, ctx);
  assert.deepEqual(out.frameworks, ['express', 'fastapi', 'flask', 'nestjs', 'nextjs']);
  assert.equal(out.dynamicCount, 2);
  assert.equal(out.unresolvedMounts, 0);
  assert.equal(out.truncated, false);
  assert.equal(out.scannerVersion, '1.95.0');
});

test('params use each framework syntax; dynamic routes have none', () => {
  const out = parseApiRoutes(raw, ctx);
  const by = (p: string) => out.endpoints.find((e) => e.path === p);
  assert.deepEqual(by('/v1/items/{item_id}')?.params, ['item_id']);
  assert.deepEqual(by('/v1/items/{item_id:int}')?.params, ['item_id']);
  assert.deepEqual(by('/api/admin/posts/[id]')?.params, ['id']);
  assert.deepEqual(by('/api/users/:id')?.params, ['id']);
  assert.deepEqual(out.endpoints.find((e) => e.dynamic)?.params, []);
  assert.deepEqual(extractParams('/u/<int:uid>/p/<slug>', 'flask'), ['uid', 'slug']);
  assert.deepEqual(extractParams('/a/[...rest]', 'nextjs'), ['rest']);
  assert.deepEqual(extractParams('/a/[[...rest]]', 'nextjs'), ['rest']);
});

test('heuristic findings: only state-changing, no auth seen, not public-by-design, not dynamic', () => {
  const out = parseApiRoutes(raw, ctx);
  assert.deepEqual(
    out.findings.map((f) => `${f.file}:${f.line}`),
    ['api/items.py:12', 'app.py:34', 'src/routes/admin.js:23'],
  );
  const f = out.findings[0]!;
  assert.equal(f.ruleId, NO_AUTH_RULE_ID);
  assert.equal(f.scanner, 'semgrep-api-routes');
  assert.equal(f.moduleId, '03');
  assert.equal(f.severity, 'low'); // DELETE
  assert.equal(out.findings[1]!.severity, 'info'); // POST
  assert.equal(f.confidence, 'potential'); // never "confirmed" from a pattern
  assert.deepEqual(f.cwe, ['CWE-306']);
  assert.match(f.title, /heuristic/i);
  assert.match(f.description ?? '', /heuristic/i);
  // No source text copied: no evidence, no raw record.
  assert.equal(f.evidence, undefined);
  assert.equal(f.raw, undefined);
  // login / register are public by design: no finding
  assert.equal(out.findings.some((x) => x.file === 'auth.py'), false);
  assert.equal(out.findings.some((x) => x.file === 'src/routes/auth.js'), false);
});

test('ScannerAdapter.parse returns the same findings', () => {
  assert.equal(apiRoutesAdapter.parse(raw, ctx).length, 3);
});

test('output is deterministic and unique on (method, path, file, line)', () => {
  const a = parseApiRoutes(raw, ctx).endpoints;
  const b = parseApiRoutes(JSON.parse(raw), ctx).endpoints;
  assert.deepEqual(a, b);
  const keys = a.map((e) => `${e.method}|${e.path}|${e.file}|${e.line}`);
  assert.equal(new Set(keys).size, keys.length);
});

test('Express: auth-looking middleware gives middleware_detected, other middleware gives unknown', () => {
  const out = run([
    res('api-route-express-middleware', 'a.js', 3, { $METHOD: 'delete', $PATH: "'/x'", $MW: 'requireAuth' }),
    res('api-route-express-middleware', 'a.js', 5, { $METHOD: 'put', $PATH: "'/y'", $MW: 'validateBody' }),
    res('api-route-express-plain', 'a.js', 9, { $METHOD: 'post', $PATH: "'/z'" }),
  ]);
  assert.deepEqual(out.endpoints.map(row), [
    'DELETE /x a.js:3 middleware_detected',
    'PUT /y a.js:5 unknown', // unclassifiable middleware is never reported as "none_detected"
    'POST /z a.js:9 none_detected',
  ]);
});

test('Express: app-wide auth middleware covers routes declared after it, not before', () => {
  const out = run([
    res('api-route-express-plain', 'a.js', 2, { $METHOD: 'post', $PATH: "'/before'" }),
    res('api-route-express-use-auth', 'a.js', 4, { $MW: 'requireAuth' }),
    res('api-route-express-plain', 'a.js', 6, { $METHOD: 'post', $PATH: "'/after'" }),
  ]);
  assert.deepEqual(out.endpoints.map(row), ['POST /before a.js:2 none_detected', 'POST /after a.js:6 middleware_detected']);
});

test('Express: mount behind auth middleware makes the router routes middleware_detected; nested prefixes chain', () => {
  const out = run([
    res('api-route-js-import-require', 'app.js', 1, { $NAME: 'api', $MOD: "'./api'" }),
    res('api-route-js-import-require', 'api.js', 1, { $NAME: 'usersRouter', $MOD: "'./users'" }),
    res('api-route-express-mount-middleware', 'app.js', 5, { $PREFIX: "'/api'", $MW: 'requireAuth', $ROUTER: 'api' }),
    res('api-route-express-mount', 'api.js', 5, { $PREFIX: "'/users'", $ROUTER: 'usersRouter' }),
    res('api-route-express-plain', 'users.js', 3, { $METHOD: 'delete', $PATH: "'/:id'" }),
    res('api-route-express-plain', 'api.js', 8, { $METHOD: 'get', $PATH: "'/'" }),
  ]);
  assert.deepEqual(out.endpoints.map(row).sort(), [
    'DELETE /api/users/:id users.js:3 middleware_detected',
    'GET /api api.js:8 middleware_detected',
  ]);
  assert.equal(out.findings.length, 0);
});

test('Express: mounts that cannot be linked to a file are counted, routes keep their own path', () => {
  const out = run([
    res('api-route-express-mount', 'app.js', 5, { $PREFIX: "'/x'", $ROUTER: 'mystery' }),
    res('api-route-express-plain', 'r.js', 3, { $METHOD: 'get', $PATH: "'/inside'" }),
  ]);
  assert.equal(out.unresolvedMounts, 1);
  assert.deepEqual(out.endpoints.map(row), ['GET /inside r.js:3 none_detected']);
});

test('Express: two files mounting each other do not loop forever', () => {
  const out = run([
    res('api-route-js-import-require', 'a.js', 1, { $NAME: 'b', $MOD: "'./b'" }),
    res('api-route-js-import-require', 'b.js', 1, { $NAME: 'a', $MOD: "'./a'" }),
    res('api-route-express-mount', 'a.js', 4, { $PREFIX: "'/b'", $ROUTER: 'b' }),
    res('api-route-express-mount', 'b.js', 4, { $PREFIX: "'/a'", $ROUTER: 'a' }),
    res('api-route-express-plain', 'a.js', 6, { $METHOD: 'get', $PATH: "'/x'" }),
  ]);
  assert.ok(out.endpoints.length >= 1 && out.endpoints.length <= 40);
});

test('Express: dynamic path is reported as dynamic, never with the source expression', () => {
  const out = run([res('api-route-express-dynamic', 'a.js', 3, { $METHOD: 'get', $PATH: 'PATH_CONST' })]);
  assert.equal(out.endpoints[0]?.path, DYNAMIC_PATH_LABEL);
  assert.equal(out.endpoints[0]?.dynamic, true);
  assert.equal(out.dynamicCount, 1);
});

test('Express: template literal with interpolation is dynamic, without is static', () => {
  const out = run([
    res('api-route-express-plain', 'a.js', 3, { $METHOD: 'get', $PATH: '`/u/${id}`' }),
    res('api-route-express-plain', 'a.js', 6, { $METHOD: 'get', $PATH: '`/plain`' }),
  ]);
  assert.deepEqual(out.endpoints.map((e) => e.path), [DYNAMIC_PATH_LABEL, '/plain']);
});

test('Fastify: route object with a method array gives one endpoint per verb; auth hook inside is seen', () => {
  const out = run([
    res('api-route-js-framework-import', 'f.js', 1, { $PKG: "'fastify'" }),
    res('api-route-fastify-route-object', 'f.js', 4, { $METHOD: "['GET', 'head']", $PATH: "'/health'" }, 8),
    res('api-route-fastify-route-object', 'f.js', 10, { $METHOD: "'POST'", $PATH: "'/users'" }, 14),
    res('api-route-fastify-auth-hook', 'f.js', 12, { $HOOK: 'fastify.authenticate' }),
  ]);
  assert.deepEqual(out.endpoints.map(row), [
    'GET /health f.js:4 none_detected',
    'HEAD /health f.js:4 none_detected',
    'POST /users f.js:10 middleware_detected',
  ]);
  assert.deepEqual(out.frameworks, ['fastify']);
});

test('Express chain: same route matched twice is kept once', () => {
  const out = run([
    res('api-route-express-chain', 'r.js', 3, { $METHOD: 'get', $PATH: "'/o'" }),
    res('api-route-express-chain', 'r.js', 3, { $METHOD: 'get', $PATH: "'/o'" }),
    res('api-route-express-chain', 'r.js', 3, { $METHOD: 'put', $PATH: "'/o'" }),
  ]);
  assert.deepEqual(out.endpoints.map(row), ['GET /o r.js:3 unknown', 'PUT /o r.js:3 unknown']);
});

test('Flask: methods list, default GET, unreadable methods value gives ALL, dynamic path', () => {
  const out = run([
    res('api-route-py-import-flask', 'a.py', 1),
    res('api-route-flask-route', 'a.py', 5, { $APP: 'app', $PATH: '"/a"' }),
    res('api-route-flask-route', 'a.py', 9, { $APP: 'app', $PATH: '"/b"' }),
    res('api-route-flask-route-methods', 'a.py', 9, { $APP: 'app', $PATH: '"/b"', $METHODS: '["GET", "post"]' }),
    res('api-route-flask-route', 'a.py', 13, { $APP: 'app', $PATH: '"/c"' }),
    res('api-route-flask-route-methods', 'a.py', 13, { $APP: 'app', $PATH: '"/c"', $METHODS: 'ALLOWED' }),
    res('api-route-flask-route-dynamic', 'a.py', 17, { $APP: 'app', $PATH: 'PATH' }),
  ]);
  assert.deepEqual(out.endpoints.map(row), [
    'GET /a a.py:5 none_detected',
    'GET /b a.py:9 none_detected',
    'POST /b a.py:9 none_detected',
    'ALL /c a.py:13 none_detected',
    `ALL ${DYNAMIC_PATH_LABEL} a.py:17 none_detected`,
  ]);
});

test('Flask: registration url_prefix replaces the blueprint prefix; login_required decorator is seen', () => {
  const out = run([
    res('api-route-py-import-flask', 'bp.py', 1),
    res('api-route-flask-blueprint-prefix', 'bp.py', 3, { $BP: 'bp', $PREFIX: '"/own"' }),
    res('api-route-py-auth-decorator', 'bp.py', 5),
    res('api-route-flask-route', 'bp.py', 6, { $APP: 'bp', $PATH: '"/me"' }, 9),
    res('api-route-py-import-from-as', 'app.py', 2, { $MOD: 'bp', $NAME: 'bp', $ALIAS: 'b2' }),
    res('api-route-flask-register-prefix', 'app.py', 6, { $APP: 'app', $BP: 'b2', $PREFIX: '"/reg"' }),
  ]);
  // The decorator is on line 5, the route range starts on line 6: NOT inside the range here, so no detection.
  // (This documents the adapter's strictness: it relies on semgrep's range including the decorator lines.)
  assert.deepEqual(out.endpoints.map(row), ['GET /reg/me bp.py:6 none_detected']);
  const inside = run([
    res('api-route-py-import-flask', 'bp.py', 1),
    res('api-route-py-auth-decorator', 'bp.py', 6),
    res('api-route-flask-route', 'bp.py', 5, { $APP: 'bp', $PATH: '"/me"' }, 9),
  ]);
  assert.equal(inside.endpoints[0]?.auth, 'middleware_detected');
});

test('Flask: before_request auth hook on the blueprint covers its routes', () => {
  const out = run([
    res('api-route-flask-before-request-auth', 'bp.py', 4, { $BP: 'bp', $HOOK: 'check_auth' }),
    res('api-route-flask-route', 'bp.py', 7, { $APP: 'bp', $PATH: '"/x"' }, 9),
  ]);
  assert.equal(out.endpoints[0]?.auth, 'middleware_detected');
});

test('Python shortcut routes are labelled by the file imports', () => {
  const out = run([
    res('api-route-py-import-flask', 'f.py', 1),
    res('api-route-fastapi-route', 'f.py', 4, { $APP: 'app', $METHOD: 'get', $PATH: '"/f"' }),
    res('api-route-fastapi-route', 'u.py', 4, { $APP: 'app', $METHOD: 'get', $PATH: '"/u"' }),
  ]);
  assert.deepEqual(out.endpoints.map((e) => `${e.path}:${e.framework}`), ['/f:flask', '/u:python-router']);
});

test('FastAPI: include_router prefix is added in front of the router prefix', () => {
  const out = run([
    res('api-route-py-import-fastapi', 'r.py', 1),
    res('api-route-fastapi-router-prefix', 'r.py', 3, { $R: 'router', $PREFIX: '"/items"' }),
    res('api-route-fastapi-route', 'r.py', 5, { $APP: 'router', $METHOD: 'get', $PATH: '"/"' }),
    res('api-route-fastapi-include-prefix', 'r.py', 9, { $APP: 'app', $R: 'router', $PREFIX: '"/v1"' }),
  ]);
  assert.equal(out.endpoints[0]?.path, '/v1/items');
});

test('FastAPI: router-wide dependency covers its routes', () => {
  const out = run([
    res('api-route-fastapi-router-auth', 'r.py', 3, { $R: 'router', $DEPS: '[Depends(get_current_user)]' }),
    res('api-route-fastapi-route', 'r.py', 5, { $APP: 'router', $METHOD: 'post', $PATH: '"/"' }, 7),
  ]);
  assert.equal(out.endpoints[0]?.auth, 'middleware_detected');
  assert.equal(out.findings.length, 0);
});

test('NestJS: no controller hit in the file keeps the route (pattern may not have matched), outside a controller is dropped', () => {
  const kept = run([res('api-route-nest-method', 'c.ts', 5, { $VERB: 'Get', $PATH: "'x'" }, 7)]);
  assert.deepEqual(kept.endpoints.map(row), ['GET /x c.ts:5 unknown']);
  const dropped = run([
    res('api-route-nest-controller', 'c.ts', 1, { $PREFIX: "'u'" }, 10),
    res('api-route-nest-method', 'c.ts', 20, { $VERB: 'Get', $PATH: "'x'" }, 22),
  ]);
  assert.equal(dropped.endpoints.length, 0);
});

test('NestJS: class-level guard covers the controller routes', () => {
  const out = run([
    res('api-route-nest-controller-bare', 'c.ts', 2, {}, 20),
    res('api-route-nest-guard-class', 'c.ts', 1, {}, 20),
    res('api-route-nest-method-root', 'c.ts', 5, { $VERB: 'Post' }, 8),
  ]);
  assert.deepEqual(out.endpoints.map(row), ['POST / c.ts:5 middleware_detected']);
});

test('Next.js: URL comes from the file path; route groups and slots are dropped; src/app works', () => {
  assert.equal(nextPathFromFile('app/api/posts/[id]/route.ts'), '/api/posts/[id]');
  assert.equal(nextPathFromFile('src/app/(admin)/api/@modal/users/route.js'), '/api/users');
  assert.equal(nextPathFromFile('app/route.ts'), '/');
  assert.equal(nextPathFromFile('app/page.tsx'), null);
  assert.equal(nextPathFromFile('lib/app-helpers/route.ts'), null);
});

test('hostile text: control characters are removed from paths and files', () => {
  const out = run([res('api-route-express-plain', 'a\u0007.js', 3, { $METHOD: 'get', $PATH: "'/x\\u0000y'" })]);
  // eslint-disable-next-line no-control-regex
  assert.equal(/[\u0000-\u001f]/.test(out.endpoints[0]?.file ?? ''), false);
});

test('cap: more than 5000 endpoints are cut and flagged as truncated', () => {
  const results = Array.from({ length: API_ROUTES_ENDPOINT_CAP + 1 }, (_, i) =>
    res('api-route-express-plain', 'big.js', i + 1, { $METHOD: 'get', $PATH: `'/p${i}'` }),
  );
  const out = run(results);
  assert.equal(out.endpoints.length, API_ROUTES_ENDPOINT_CAP);
  assert.equal(out.truncated, true);
});

test('empty output and missing results are fine; invalid JSON throws a message without quoting the input', () => {
  assert.equal(parseApiRoutes({ version: '1.95.0' }, ctx).endpoints.length, 0);
  assert.equal(parseApiRoutes('{"results": []}', ctx).endpoints.length, 0);
  assert.throws(() => parseApiRoutes('not json {', ctx), (e: unknown) => e instanceof Error && !e.message.includes('not json'));
});

test('literal() and joinUrl() helpers', () => {
  assert.equal(literal("'/a'"), '/a');
  assert.equal(literal('"/a"'), '/a');
  assert.equal(literal('f"/a/{x}"'), null);
  assert.equal(literal('r"/a"'), '/a');
  assert.equal(literal('`/a/${x}`'), null);
  assert.equal(literal("'/a' + b"), null);
  assert.equal(literal("'/a' + '/b'"), null);
  assert.equal(literal(undefined), null);
  assert.equal(joinUrl('/a/', '/b'), '/a/b');
  assert.equal(joinUrl('', '/'), '/');
  assert.equal(joinUrl('api', 'users', ''), '/api/users');
});
