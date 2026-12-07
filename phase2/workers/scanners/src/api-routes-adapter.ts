// API route extraction adapter (module 03, API discovery). Pure function: turns the `--json` output of semgrep run
// with phase2/rules/semgrep/api-routes into (a) endpoint inventory records and (b) the heuristic findings.
// No I/O, no process execution, no reading of source files.
//
// WHAT IT READS: only rule ids, file paths, line numbers and the captured METAVARIABLES
// (`extra.metavars.$PATH.abstract_content` etc). It never reads `extra.message` and never needs `extra.lines`
// (semgrep prints "requires login" there when not logged in). UNVERIFIED: the exact `abstract_content` text of a
// string-literal metavariable (with or without quotes). `literal()` accepts both.
//
// BEST-EFFORT, by design (said in the README and the UI): routes that are built at run time are reported as
// "(dynamic path)", routes of unsupported frameworks are simply absent, and nothing here ever claims the list is
// complete. The `auth` value is a HEURISTIC about NAMES (an auth-looking middleware/decorator/guard/call), not a
// statement about whether the endpoint is protected.
import type { AdapterContext, NormalizedFinding, ScannerAdapter, Severity } from '@audit/shared';
import { relativizePath } from '../semgrep/src/adapter.js';
import { parseJsonInput } from './paths.js';

export const API_ROUTES_SCANNER_NAME = 'semgrep-api-routes';
/** Contract 5: the ingest endpoint accepts at most 5000 endpoints; we cut here so the POST is never rejected. */
export const API_ROUTES_ENDPOINT_CAP = 5000;
/** Path shown for routes whose path is not a plain string literal. */
export const DYNAMIC_PATH_LABEL = '(dynamic path)';
/** ruleId of the one finding this adapter can emit. */
export const NO_AUTH_RULE_ID = 'api-route-no-auth-detected';

export type ApiAuthHeuristic = 'none_detected' | 'middleware_detected' | 'unknown';

/**
 * Same fields as ApiEndpointDto (packages/shared/src/api-inventory-api.ts) without the server-assigned `id`,
 * plus `dynamic`. Declared locally so this file does not depend on the order of the barrel merge.
 */
export interface ExtractedEndpoint {
  method: string; // GET POST PUT PATCH DELETE HEAD OPTIONS TRACE, or ALL (any method / method not detected)
  path: string;
  framework: string; // express | fastify | node-router | nestjs | nextjs | flask | fastapi | python-router
  file: string;
  line: number;
  auth: ApiAuthHeuristic;
  params: string[];
  /** true when the path is computed at run time (path is then DYNAMIC_PATH_LABEL). Not stored by the API. */
  dynamic: boolean;
}

export interface ApiRoutesExtraction {
  endpoints: ExtractedEndpoint[];
  findings: NormalizedFinding[];
  frameworks: string[];
  dynamicCount: number;
  /** Router mounts / blueprint registrations we saw but could not link to a file (prefixes may be missing). */
  unresolvedMounts: number;
  truncated: boolean;
  scannerVersion: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Raw semgrep shapes (only what we read)
// ---------------------------------------------------------------------------------------------------------------
interface SemgrepMetavar {
  abstract_content?: string;
  propagated_value?: { svalue_abstract_content?: string };
}
interface SemgrepResult {
  check_id?: string;
  path?: string;
  start?: { line?: number };
  end?: { line?: number };
  extra?: { metavars?: Record<string, SemgrepMetavar> };
}
interface SemgrepOutput {
  version?: string;
  results?: SemgrepResult[];
}

interface Hit {
  rule: string; // last segment of check_id, e.g. "api-route-express-plain"
  file: string;
  start: number;
  end: number;
  mv: Record<string, string>; // metavariable name (with "$") -> source text
}

/** A route before mount prefixes / router-level auth are applied. */
interface Draft {
  method: string;
  /** Path inside its own file (router-relative). null = dynamic. */
  rel: string | null;
  framework: string;
  file: string;
  line: number;
  auth: ApiAuthHeuristic;
  lang: 'js' | 'py' | 'nest' | 'next';
  receiver?: string; // python: decorator receiver variable
}

const HTTP_VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE'] as const;
/** Names that look like authentication. Mirrors the regexes in the rule files (kept loose on purpose). */
const AUTH_NAME = /(auth|jwt|passport|session|protect|guard|login|bearer|token|verify|current_?user)/i;
const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE', 'ALL']);
/** Endpoints that are public by design; no "no auth detected" finding is raised for them. */
// Matched against whole path segments only (so "/shopping-cart" does not count as "ping").
const PUBLIC_BY_DESIGN =
  /(?:^|[/_-])(?:login|log-in|signin|sign-in|logout|register|signup|sign-up|token|callback|webhook|health|ping|forgot|reset-password|password-reset|oauth)(?:$|[/_.:-])/i;
const JS_EXT = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx'];
const NEXT_ROUTE_FILE = /(?:^|\/)app\/(?:.*\/)?route\.(?:[cm]?[jt]sx?)$/;
const MAX_MOUNT_DEPTH = 6;
const MAX_EFFECTIVE_PREFIXES = 20;

// ---------------------------------------------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------------------------------------------

/** Remove control characters (repo-derived text is hostile) and cap the length. */
function clean(s: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

/**
 * The text of ONE plain string literal without its quotes, or null when the expression is anything else
 * (variable, f-string, concatenation, template string with ${...}). Handles optional Python string prefixes.
 */
export function literal(text: string | undefined): string | null {
  if (text === undefined) return null;
  const t = text.trim().replace(/^[rRbBuU](?=['"])/, '');
  const m = /^(['"`])([\s\S]*)\1$/.exec(t);
  if (!m) return null;
  const quote = m[1];
  const inner = m[2] ?? '';
  if (quote === '`' && inner.includes('${')) return null;
  // A quote of the same kind inside means this was `'a' + 'b'`, not one literal.
  if (quote !== '`' && new RegExp(`(^|[^\\\\])${quote}`).test(inner)) return null;
  return inner;
}

/** Join URL parts with single slashes, a leading slash and no trailing slash (except for the root "/"). */
export function joinUrl(...parts: string[]): string {
  const joined = parts
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .join('/');
  const out = ('/' + joined).replace(/\/{2,}/g, '/');
  return out.length > 1 ? out.replace(/\/+$/, '') : out;
}

/** Path parameter names, using each framework's own syntax. Max 50, de-duplicated. */
export function extractParams(path: string, framework: string): string[] {
  let re: RegExp;
  switch (framework) {
    case 'flask':
      re = /<(?:[^:<>]+:)?([A-Za-z_]\w*)>/g;
      break;
    case 'fastapi':
    case 'python-router':
      re = /\{([A-Za-z_]\w*)(?::[^}]*)?\}/g;
      break;
    case 'nextjs':
      re = /\[\[?(?:\.\.\.)?([A-Za-z_]\w*)\]?\]/g;
      break;
    default:
      re = /:([A-Za-z_]\w*)/g;
  }
  const out: string[] = [];
  for (const m of path.matchAll(re)) {
    const name = m[1];
    if (name && !out.includes(name)) out.push(name);
    if (out.length >= 50) break;
  }
  return out;
}

/** HTTP verbs mentioned in a text such as `"POST"` or `["GET", "head"]`. Empty when none (method not literal). */
function verbsIn(text: string | undefined): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const m of text.matchAll(/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/gi)) {
    found.add((m[1] ?? '').toUpperCase());
  }
  return [...found];
}

function normalizeMethod(raw: string | undefined): string {
  const up = (raw ?? '').trim().toUpperCase();
  if (up === 'ALL') return 'ALL';
  return (HTTP_VERBS as readonly string[]).includes(up) ? up : 'ALL';
}

function dirname(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

/** Resolve "a/b/../c" style paths; null if the path climbs above the scan root. */
function normalizePosix(p: string): string | null {
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join('/');
}

/** Relative JS/TS import specifier -> a file that has route hits (or mounts), or null. */
function resolveJsModule(fromFile: string, spec: string, known: Set<string>): string | null {
  const base = normalizePosix(dirname(fromFile) + '/' + spec);
  if (base === null) return null;
  const candidates = [base, ...JS_EXT.map((e) => base + e), ...JS_EXT.map((e) => `${base}/index${e}`)];
  // TypeScript ESM style: import "./a.js" while the file on disk is a.ts.
  const swapped = base.replace(/\.(?:js|mjs|cjs)$/, '');
  if (swapped !== base) candidates.push(...['.ts', '.tsx', '.mts', '.cts'].map((e) => swapped + e));
  return candidates.find((c) => known.has(c)) ?? null;
}

/** Python module "pkg.auth" or ".auth" -> the one known file that can be it, or null when none or ambiguous. */
function resolvePyModule(fromFile: string, mod: string, known: Set<string>): string | null {
  const modPath = mod.replace(/^\.+/, '').replace(/\./g, '/');
  if (!modPath) return null;
  const hits = [...known].filter((f) => {
    const stem = f.replace(/\.py$/, '').replace(/\/__init__$/, '');
    return stem === modPath || stem.endsWith('/' + modPath);
  });
  if (hits.length === 1) return hits[0] ?? null;
  // Several files with that module name: prefer the one in the same folder as the importer.
  const same = hits.filter((f) => dirname(f) === dirname(fromFile));
  return same.length === 1 ? (same[0] ?? null) : null;
}

/** Next.js app-router URL from the file path: app/api/posts/[id]/route.ts -> /api/posts/[id]. */
export function nextPathFromFile(file: string): string | null {
  if (!NEXT_ROUTE_FILE.test(file)) return null;
  const segs = file.split('/');
  const appIdx = segs.indexOf('app');
  if (appIdx < 0) return null;
  const urlSegs = segs
    .slice(appIdx + 1, -1) // drop "app" and the route.ts file name
    .filter((s) => !(s.startsWith('(') && s.endsWith(')'))) // route groups are not part of the URL
    .filter((s) => !s.startsWith('@')); // parallel-route slots are not part of the URL
  return joinUrl(...urlSegs);
}

// ---------------------------------------------------------------------------------------------------------------
// Step 1: raw semgrep results -> hits
// ---------------------------------------------------------------------------------------------------------------
function toHits(results: SemgrepResult[], ctx: AdapterContext): Hit[] {
  const hits: Hit[] = [];
  for (const r of results) {
    if (!r.check_id || !r.path || typeof r.start?.line !== 'number') continue;
    const rule = r.check_id.split('.').pop() ?? '';
    // Ignore results of any other rule that might share the run (e.g. AppSec rules).
    if (!rule.startsWith('api-route-')) continue;
    const mv: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.extra?.metavars ?? {})) {
      const text = v?.abstract_content ?? v?.propagated_value?.svalue_abstract_content;
      if (typeof text === 'string') mv[k] = text;
    }
    hits.push({
      rule,
      file: relativizePath(r.path, ctx.targetRoot),
      start: r.start.line,
      end: typeof r.end?.line === 'number' ? r.end.line : r.start.line,
      mv,
    });
  }
  return hits;
}

function groupByFile(hits: Hit[]): Map<string, Hit[]> {
  const m = new Map<string, Hit[]>();
  for (const h of hits) {
    const list = m.get(h.file);
    if (list) list.push(h);
    else m.set(h.file, [h]);
  }
  return m;
}

const within = (h: Hit, outer: { start: number; end: number }): boolean =>
  h.start >= outer.start && h.start <= outer.end;

// ---------------------------------------------------------------------------------------------------------------
// Step 2a: JavaScript / TypeScript (Express-style, Fastify) drafts + mounts
// ---------------------------------------------------------------------------------------------------------------
interface JsMount {
  from: string;
  line: number;
  prefix: string;
  routerName: string;
  auth: boolean;
}

function jsFileFramework(fileHits: Hit[]): string {
  const pkgs = fileHits
    .filter((h) => h.rule === 'api-route-js-framework-import')
    .map((h) => (literal(h.mv['$PKG']) ?? '').replace(/^@koa\/router$/, 'koa-router'));
  if (pkgs.includes('fastify')) return 'fastify';
  if (pkgs.includes('express')) return 'express';
  // Another Express-like framework we can only name (koa-router, hono, restify): report it as the generic label.
  return 'node-router';
}

function collectJs(
  byFile: Map<string, Hit[]>,
  drafts: Draft[],
  mounts: JsMount[],
  imports: Map<string, Map<string, string>>, // file -> local name -> module specifier
): void {
  for (const [file, fileHits] of byFile) {
    const fw = jsFileFramework(fileHits);
    // Lines where an auth-looking middleware is applied to the whole app/router.
    const useAuthLines = fileHits.filter((h) => h.rule === 'api-route-express-use-auth').map((h) => h.start);
    const authBefore = (line: number): boolean => useAuthLines.some((l) => l < line);

    for (const h of fileHits) {
      switch (h.rule) {
        case 'api-route-express-plain':
        case 'api-route-express-middleware':
        case 'api-route-express-dynamic':
        case 'api-route-express-chain': {
          const rel = literal(h.mv['$PATH']);
          let auth: ApiAuthHeuristic;
          if (h.rule === 'api-route-express-plain') auth = 'none_detected';
          else if (h.rule === 'api-route-express-middleware') {
            // Only the FIRST middleware is captured. An auth-looking name proves "detected"; any other middleware
            // is unclassifiable (it may do auth under another name), so "unknown", never "none_detected".
            auth = AUTH_NAME.test(h.mv['$MW'] ?? '') ? 'middleware_detected' : 'unknown';
          } else auth = 'unknown'; // dynamic / chain: arguments between path and handler are not captured
          if (authBefore(h.start)) auth = 'middleware_detected';
          drafts.push({
            method: normalizeMethod(h.mv['$METHOD']),
            rel,
            framework: fw,
            file,
            line: h.start,
            auth,
            lang: 'js',
          });
          break;
        }
        case 'api-route-fastify-route-object': {
          const verbs = verbsIn(h.mv['$METHOD']);
          const hook = fileHits.some((x) => x.rule === 'api-route-fastify-auth-hook' && within(x, h));
          const rel = literal(h.mv['$PATH']);
          for (const method of verbs.length ? verbs : ['ALL']) {
            drafts.push({
              method,
              rel,
              framework: 'fastify',
              file,
              line: h.start,
              auth: hook || authBefore(h.start) ? 'middleware_detected' : 'none_detected',
              lang: 'js',
            });
          }
          break;
        }
        case 'api-route-express-mount':
        case 'api-route-express-mount-middleware':
        case 'api-route-fastify-register-prefix': {
          const prefix = literal(h.mv['$PREFIX']);
          const routerName = h.mv['$ROUTER'] ?? h.mv['$PLUGIN'];
          if (prefix === null || !routerName) break;
          mounts.push({
            from: file,
            line: h.start,
            prefix,
            routerName,
            auth:
              (h.rule === 'api-route-express-mount-middleware' && AUTH_NAME.test(h.mv['$MW'] ?? '')) ||
              authBefore(h.start),
          });
          break;
        }
        case 'api-route-js-import-require':
        case 'api-route-js-import-es': {
          const name = h.mv['$NAME'];
          const spec = literal(h.mv['$MOD']);
          if (!name || spec === null) break;
          let perFile = imports.get(file);
          if (!perFile) imports.set(file, (perFile = new Map()));
          perFile.set(name, spec);
          break;
        }
        default:
          break;
      }
    }
  }
}

/** Applies mount prefixes: link each mount to the file of its router, then expand every draft per mount chain. */
function applyJsMounts(
  drafts: Draft[],
  mounts: JsMount[],
  imports: Map<string, Map<string, string>>,
  known: Set<string>,
): { endpoints: ExtractedEndpoint[]; unresolved: number } {
  const into = new Map<string, { from: string; prefix: string; auth: boolean }[]>();
  let unresolved = 0;
  for (const m of mounts) {
    const spec = imports.get(m.from)?.get(m.routerName);
    const target = spec ? resolveJsModule(m.from, spec, known) : null;
    if (!target) {
      unresolved++;
      continue;
    }
    const list = into.get(target) ?? [];
    list.push({ from: m.from, prefix: m.prefix, auth: m.auth });
    into.set(target, list);
  }

  // All prefix chains that lead to `file` (depth and count capped; a cycle ends the chain).
  const effective = (file: string, depth: number, seen: Set<string>): { prefix: string; auth: boolean }[] => {
    const parents = into.get(file);
    if (!parents || depth >= MAX_MOUNT_DEPTH || seen.has(file)) return [{ prefix: '', auth: false }];
    const out: { prefix: string; auth: boolean }[] = [];
    const nextSeen = new Set(seen).add(file);
    for (const p of parents) {
      for (const up of effective(p.from, depth + 1, nextSeen)) {
        out.push({ prefix: joinUrl(up.prefix, p.prefix), auth: up.auth || p.auth });
        if (out.length >= MAX_EFFECTIVE_PREFIXES) return out;
      }
    }
    return out;
  };

  const cache = new Map<string, { prefix: string; auth: boolean }[]>();
  const endpoints: ExtractedEndpoint[] = [];
  for (const d of drafts) {
    let chains = cache.get(d.file);
    if (!chains) cache.set(d.file, (chains = effective(d.file, 0, new Set())));
    for (const c of chains) {
      endpoints.push(finish(d, d.rel === null ? null : joinUrl(c.prefix, d.rel), c.auth ? 'middleware_detected' : d.auth));
    }
  }
  return { endpoints, unresolved };
}

function finish(d: Draft, path: string | null, auth: ApiAuthHeuristic): ExtractedEndpoint {
  const shown = path === null ? DYNAMIC_PATH_LABEL : clean(path, 500);
  return {
    method: d.method,
    path: shown,
    framework: d.framework,
    file: clean(d.file, 500),
    line: d.line,
    auth,
    params: path === null ? [] : extractParams(shown, d.framework),
    dynamic: path === null,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Step 2b: Python (Flask, FastAPI)
// ---------------------------------------------------------------------------------------------------------------
interface PyRegistration {
  from: string; // file that registers / includes
  name: string; // local variable name used in the call
  prefix: string | null;
}

function collectPy(
  byFile: Map<string, Hit[]>,
  drafts: Draft[],
  ownPrefix: Map<string, string>, // `${file}\u0000${var}` -> prefix given where the blueprint/router was created
  registrations: PyRegistration[],
  imports: Map<string, Map<string, { mod: string; orig: string }>>,
  receiverAuth: Set<string>, // `${file}\u0000${var}`
): void {
  const key = (file: string, v: string): string => `${file}\u0000${v}`;
  for (const [file, fileHits] of byFile) {
    const flask = fileHits.some((h) => h.rule === 'api-route-py-import-flask');
    const fastapi = fileHits.some((h) => h.rule === 'api-route-py-import-fastapi');
    // Shortcut routes (@x.get) look the same in both frameworks: decide by the import.
    const shortcutFw = flask && !fastapi ? 'flask' : fastapi ? 'fastapi' : 'python-router';
    const authHits = fileHits.filter((h) => h.rule === 'api-route-py-auth-decorator' || h.rule === 'api-route-fastapi-depends-auth');
    const methodsAt = new Map<number, string[]>();
    for (const h of fileHits) if (h.rule === 'api-route-flask-route-methods') methodsAt.set(h.start, verbsIn(h.mv['$METHODS']));

    for (const h of fileHits) {
      switch (h.rule) {
        case 'api-route-flask-route':
        case 'api-route-flask-route-dynamic':
        case 'api-route-fastapi-route':
        case 'api-route-fastapi-route-dynamic': {
          const isFlask = h.rule.startsWith('api-route-flask-');
          const receiver = h.mv['$APP'] ?? '';
          const rel = literal(h.mv['$PATH']);
          const framework = isFlask ? 'flask' : shortcutFw;
          let methods: string[];
          if (isFlask) {
            const m = methodsAt.get(h.start);
            // No methods= argument: Flask default is GET. A methods= value we cannot read (variable): ALL.
            methods = m === undefined ? (h.rule === 'api-route-flask-route-dynamic' ? ['ALL'] : ['GET']) : m.length ? m : ['ALL'];
          } else methods = [normalizeMethod(h.mv['$METHOD'])];
          const covered =
            authHits.some((a) => within(a, h)) || receiverAuth.has(key(file, receiver));
          for (const method of methods) {
            drafts.push({
              method,
              rel,
              framework,
              file,
              line: h.start,
              auth: covered ? 'middleware_detected' : 'none_detected',
              lang: 'py',
              receiver,
            });
          }
          break;
        }
        case 'api-route-flask-blueprint-prefix':
          if (h.mv['$BP'] && literal(h.mv['$PREFIX']) !== null) ownPrefix.set(key(file, h.mv['$BP']), literal(h.mv['$PREFIX']) ?? '');
          break;
        case 'api-route-fastapi-router-prefix':
          if (h.mv['$R'] && literal(h.mv['$PREFIX']) !== null) ownPrefix.set(key(file, h.mv['$R']), literal(h.mv['$PREFIX']) ?? '');
          break;
        case 'api-route-flask-register-prefix':
        case 'api-route-flask-register':
        case 'api-route-fastapi-include-prefix':
        case 'api-route-fastapi-include': {
          const name = h.mv['$BP'] ?? h.mv['$R'];
          if (!name || !/^[A-Za-z_]\w*$/.test(name)) break;
          const prefix = h.rule.endsWith('-prefix') ? literal(h.mv['$PREFIX']) : null;
          registrations.push({ from: file, name, prefix });
          break;
        }
        case 'api-route-flask-before-request-auth':
          if (h.mv['$BP']) receiverAuth.add(key(file, h.mv['$BP']));
          break;
        case 'api-route-fastapi-router-auth':
          if (h.mv['$R']) receiverAuth.add(key(file, h.mv['$R']));
          break;
        case 'api-route-py-import-from-as':
        case 'api-route-py-import-from': {
          const orig = h.mv['$NAME'];
          const local = h.mv['$ALIAS'] ?? orig;
          const mod = h.mv['$MOD'];
          if (!orig || !local || !mod) break;
          let perFile = imports.get(file);
          if (!perFile) imports.set(file, (perFile = new Map()));
          perFile.set(local, { mod, orig });
          break;
        }
        default:
          break;
      }
    }
  }
}

function applyPyMounts(
  drafts: Draft[],
  ownPrefix: Map<string, string>,
  registrations: PyRegistration[],
  imports: Map<string, Map<string, { mod: string; orig: string }>>,
  known: Set<string>,
): { endpoints: ExtractedEndpoint[]; unresolved: number } {
  const key = (file: string, v: string): string => `${file}\u0000${v}`;
  // target (file,var) -> registration prefixes given at register/include time
  const registered = new Map<string, (string | null)[]>();
  let unresolved = 0;
  for (const r of registrations) {
    let targetFile = r.from;
    let targetVar = r.name;
    const imp = imports.get(r.from)?.get(r.name);
    if (imp) {
      const f = resolvePyModule(r.from, imp.mod, known);
      if (!f) {
        unresolved++;
        continue;
      }
      targetFile = f;
      targetVar = imp.orig;
    }
    const k = key(targetFile, targetVar);
    registered.set(k, [...(registered.get(k) ?? []), r.prefix]);
  }

  const endpoints: ExtractedEndpoint[] = [];
  for (const d of drafts) {
    const own = d.receiver ? ownPrefix.get(key(d.file, d.receiver)) : undefined;
    const regs = d.receiver ? registered.get(key(d.file, d.receiver)) : undefined;
    // Prefix variants this route is served under. Flask: the prefix given at registration REPLACES the blueprint's
    // own url_prefix (Flask docs; verify on upgrade). FastAPI: include_router's prefix is ADDED in front of the
    // router's own prefix.
    const variants: string[] =
      !regs || regs.length === 0
        ? [own ?? '']
        : regs.map((p) => (d.framework === 'flask' ? (p ?? own ?? '') : joinUrl(p ?? '', own ?? '')));
    for (const v of [...new Set(variants)].slice(0, MAX_EFFECTIVE_PREFIXES)) {
      endpoints.push(finish(d, d.rel === null ? null : joinUrl(v, d.rel), d.auth));
    }
  }
  return { endpoints, unresolved };
}

// ---------------------------------------------------------------------------------------------------------------
// Step 2c: NestJS and Next.js
// ---------------------------------------------------------------------------------------------------------------
function collectNest(byFile: Map<string, Hit[]>, all: Hit[]): ExtractedEndpoint[] {
  // First global prefix in the scan wins (a repo normally has one main.ts).
  const globalPrefixHit = all.find((h) => h.rule === 'api-route-nest-global-prefix');
  const globalPrefix = globalPrefixHit ? (literal(globalPrefixHit.mv['$PREFIX']) ?? '') : '';
  const out: ExtractedEndpoint[] = [];

  for (const [file, fileHits] of byFile) {
    const controllers = fileHits.filter((h) => h.rule === 'api-route-nest-controller' || h.rule === 'api-route-nest-controller-bare');
    const guardClasses = fileHits.filter((h) => h.rule === 'api-route-nest-guard-class');
    const guardMethods = fileHits.filter((h) => h.rule === 'api-route-nest-guard-method');
    for (const h of fileHits) {
      if (!['api-route-nest-method', 'api-route-nest-method-root', 'api-route-nest-method-dynamic'].includes(h.rule)) continue;
      // Smallest controller whose range contains the method. No controller hit in the file at all (the class
      // pattern may not have matched, UNVERIFIED): keep the route without a controller prefix rather than lose it.
      const owner = controllers
        .filter((c) => within(h, c))
        .sort((a, b) => a.end - a.start - (b.end - b.start))[0];
      if (!owner && controllers.length > 0) continue; // a decorator outside any controller is not a route
      const controllerPrefix = owner ? (literal(owner.mv['$PREFIX']) ?? '') : '';
      const rel = h.rule === 'api-route-nest-method-root' ? '' : literal(h.mv['$PATH']);
      const guarded =
        guardClasses.some((g) => h.start >= g.start && h.end <= g.end) ||
        guardMethods.some((g) => g.end === h.end || (h.start >= g.start && h.end <= g.end));
      const draft: Draft = {
        method: normalizeMethod(h.mv['$VERB']),
        rel: rel === null ? null : joinUrl(globalPrefix, controllerPrefix, rel),
        framework: 'nestjs',
        file,
        line: h.start,
        // Guards can also be registered globally (APP_GUARD), which a pattern cannot see: never "none_detected".
        auth: guarded ? 'middleware_detected' : 'unknown',
        lang: 'nest',
      };
      out.push(finish(draft, draft.rel, draft.auth));
    }
  }
  return out;
}

function collectNext(byFile: Map<string, Hit[]>): ExtractedEndpoint[] {
  const out: ExtractedEndpoint[] = [];
  for (const [file, fileHits] of byFile) {
    const url = nextPathFromFile(file);
    if (url === null) continue; // an exported GET in a non-route file is not an endpoint
    const authHits = fileHits.filter((h) => h.rule === 'api-route-next-auth-hint');
    for (const h of fileHits) {
      if (h.rule !== 'api-route-next-handler') continue;
      const draft: Draft = {
        method: normalizeMethod(h.mv['$M']),
        rel: url,
        framework: 'nextjs',
        file,
        line: h.start,
        // A middleware.ts guarding the route is invisible here, so no hit means "unknown", not "none_detected".
        auth: authHits.some((a) => within(a, h)) ? 'middleware_detected' : 'unknown',
        lang: 'next',
      };
      out.push(finish(draft, url, draft.auth));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Step 3: findings (heuristic, low/info) and the public API
// ---------------------------------------------------------------------------------------------------------------
function findingFor(e: ExtractedEndpoint, version: string): NormalizedFinding | null {
  if (e.auth !== 'none_detected' || e.dynamic) return null;
  if (!STATE_CHANGING.has(e.method)) return null;
  if (PUBLIC_BY_DESIGN.test(e.path)) return null;
  const severity: Severity = e.method === 'POST' || e.method === 'ALL' ? 'info' : 'low';
  return {
    scanner: API_ROUTES_SCANNER_NAME,
    scannerVersion: version,
    ruleId: NO_AUTH_RULE_ID,
    moduleId: '03',
    title: 'State-changing endpoint with no authentication check detected (heuristic)',
    description:
      `Heuristic, not a confirmed gap: the route ${e.method} ${e.path} changes data and we did not see an ` +
      'authentication-looking middleware, decorator, guard or call on it. Authentication may still be enforced ' +
      'elsewhere (a gateway, a global setting, code under another name) and this check cannot see that. ' +
      'If the endpoint is meant to be public, you can ignore this note.',
    severity,
    // 'potential' = a pattern hint that needs a human to confirm; never 'confirmed' from a static pattern.
    confidence: 'potential',
    file: e.file,
    line: e.line,
    cwe: ['CWE-306'],
    // No evidence/snippet: the note needs none and source text is never copied into findings here.
  };
}

/** Full extraction: endpoint inventory, heuristic findings and the stats the runner posts to the API. */
export function parseApiRoutes(rawOutput: string | object, ctx: AdapterContext): ApiRoutesExtraction {
  const data = parseJsonInput(rawOutput, 'semgrep-api-routes') as SemgrepOutput;
  const scannerVersion = typeof data.version === 'string' ? data.version : 'unknown';
  const hits = toHits(Array.isArray(data.results) ? data.results : [], ctx);

  const byFile = groupByFile(hits);
  const isPy = (f: string): boolean => f.endsWith('.py');
  const jsFiles = new Map([...byFile].filter(([f, hs]) => !isPy(f) && hs.some((h) => /^api-route-(express|fastify|js)-/.test(h.rule))));
  const pyFiles = new Map([...byFile].filter(([f]) => isPy(f)));
  const nestFiles = new Map([...byFile].filter(([, hs]) => hs.some((h) => h.rule.startsWith('api-route-nest-'))));
  const nextFiles = new Map([...byFile].filter(([, hs]) => hs.some((h) => h.rule.startsWith('api-route-next-'))));

  // JS family
  const jsDrafts: Draft[] = [];
  const jsMounts: JsMount[] = [];
  const jsImports = new Map<string, Map<string, string>>();
  collectJs(jsFiles, jsDrafts, jsMounts, jsImports);
  // Files a mount can point at: every JS file that has a route or a mount hit.
  const jsKnown = new Set<string>([...jsDrafts.map((d) => d.file), ...jsMounts.map((m) => m.from)]);
  const js = applyJsMounts(jsDrafts, jsMounts, jsImports, jsKnown);

  // Python family
  const pyDrafts: Draft[] = [];
  const ownPrefix = new Map<string, string>();
  const regs: PyRegistration[] = [];
  const pyImports = new Map<string, Map<string, { mod: string; orig: string }>>();
  const receiverAuth = new Set<string>();
  collectPy(pyFiles, pyDrafts, ownPrefix, regs, pyImports, receiverAuth);
  const py = applyPyMounts(pyDrafts, ownPrefix, regs, pyImports, new Set(pyDrafts.map((d) => d.file)));

  const nest = collectNest(nestFiles, hits);
  const next = collectNext(nextFiles);

  // De-duplicate on the database unique key (method, path, file, line) and order deterministically.
  const seen = new Map<string, ExtractedEndpoint>();
  for (const e of [...js.endpoints, ...py.endpoints, ...nest, ...next]) {
    const k = `${e.method}\u0000${e.path}\u0000${e.file}\u0000${e.line}`;
    const prev = seen.get(k);
    // Same route found twice (for example chained route().get().post() matches): keep the stronger auth signal.
    if (!prev || (prev.auth !== 'middleware_detected' && e.auth === 'middleware_detected')) seen.set(k, e);
  }
  // Plain code-unit comparison (not localeCompare) so the order does not depend on the server locale.
  const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
  const all = [...seen.values()].sort(
    (a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.method, b.method) || cmp(a.path, b.path),
  );
  const truncated = all.length > API_ROUTES_ENDPOINT_CAP;
  const endpoints = truncated ? all.slice(0, API_ROUTES_ENDPOINT_CAP) : all;

  const findings: NormalizedFinding[] = [];
  for (const e of endpoints) {
    const f = findingFor(e, scannerVersion);
    if (f) findings.push(f);
  }

  return {
    endpoints,
    findings,
    frameworks: [...new Set(endpoints.map((e) => e.framework))].sort(),
    dynamicCount: endpoints.filter((e) => e.dynamic).length,
    unresolvedMounts: js.unresolved + py.unresolved,
    truncated,
    scannerVersion,
  };
}

/**
 * ScannerAdapter view: only the heuristic findings (the inventory is its own table, not findings). The runner calls
 * parseApiRoutes() directly to get the endpoints too.
 */
export const apiRoutesAdapter: ScannerAdapter = {
  name: API_ROUTES_SCANNER_NAME,
  moduleId: '03',
  parse(rawOutput: string | object, ctx: AdapterContext): NormalizedFinding[] {
    return parseApiRoutes(rawOutput, ctx).findings;
  },
};

export default apiRoutesAdapter;
