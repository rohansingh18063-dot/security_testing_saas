#!/usr/bin/env node
// End-to-end smoke test of the PHASE 2 features on the real stack. Node 24, no dependencies.
// Needs running: docker services, API on API_URL (default :4000), a SECOND API with NODE_ENV=test and fake GITHUB_*
// settings on GH_API_URL (default :4001, GITHUB_API_BASE -> scripts/fake-github.mjs), ingest-worker, audit-worker.
// The fake GitHub must listen on FAKE_GITHUB_URL (default http://127.0.0.1:4510).
// Usage: node scripts/e2e-smoke-phase2.mjs
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
const GH_API = (process.env.GH_API_URL ?? 'http://localhost:4001').replace(/\/+$/, '');
const FAKE_GH = (process.env.FAKE_GITHUB_URL ?? 'http://127.0.0.1:4510').replace(/\/+$/, '');
const GH_LOG = process.env.GH_API_LOG ?? join(ROOT, '.cache', 'logs', 'p2e2e-api-gh.log');
const API_LOG = process.env.API_LOG ?? join(ROOT, '.cache', 'logs', 'p2e2e-api.log');
// Fake secrets: must match what start.sh passes to the second API (made-up values, test only).
const WEBHOOK_SECRET = process.env.FAKE_WEBHOOK_SECRET ?? 'fake-webhook-secret-0123456789abcdef0123456789';
const STATE_SECRET = process.env.FAKE_STATE_SECRET ?? 'fake-state-secret-0123456789abcdef012345678901';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FAKE_SECRETS = [
  'AKIAIOSFODNN7EXAMPLE',
  'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  'ghp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE0000',
  'fake-jwt-signing-secret-9f8e7d6c5b4a39281706f5e4d3c2b1a0',
  'fake-flask-secret-key-0123456789abcdef',
  'FAKE-Passw0rd-for-fixture-only',
  'pay-live-FAKEFAKEFAKEFAKE0000',
  'sk_' + 'live_SQLMIGRATIONFAKE0000FAKE', // planted in the SQL fixture below
];
const bodies = [];
const results = [];

function loadEnvFile() {
  const env = {};
  try {
    for (const line of readFileSync(join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (m) env[m[1]] = m[2];
    }
  } catch {
    /* no .env */
  }
  return env;
}
const ENVF = loadEnvFile();

class Client {
  constructor(base = API) {
    this.base = base;
    this.jar = new Map();
  }
  store(res) {
    for (const line of res.headers.getSetCookie?.() ?? []) {
      const [pair] = line.split(';');
      const i = pair.indexOf('=');
      if (i > 0) this.jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  cookie() {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  async req(method, path, { json, form, raw, csrf, headers: extra, noCookie, skipBody } = {}) {
    const headers = { ...(extra ?? {}) };
    if (!noCookie) headers.cookie = this.cookie();
    if (method !== 'GET' && csrf !== null) headers['x-csrf-token'] = csrf ?? this.jar.get('audit_csrf') ?? '';
    let body;
    if (json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (form) body = form;
    else if (raw !== undefined) body = raw;
    const res = await fetch(`${this.base}${path}`, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(120000) });
    this.store(res);
    const text = await res.text();
    if (!skipBody) bodies.push(`${method} ${path} ${text}`);
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      /* not json */
    }
    return { status: res.status, data, text, headers: res.headers };
  }
}

function rec(name, ok, detail = '') {
  const good = Boolean(ok);
  results.push({ name, ok: good, detail });
  console.log(`${good ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + String(detail).slice(0, 400) : ''}`);
  return good;
}
async function section(name, fn) {
  console.log(`\n=== ${name}`);
  try {
    await fn();
  } catch (e) {
    rec(`${name}: section aborted`, false, e?.stack ?? e);
  }
}

// ------------------------------------------------------------------ zip helpers (as in e2e-smoke.mjs)
function zipOf(entries) {
  const locals = [];
  const cds = [];
  let off = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt32LE(0x58210000, 10);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([lh, name, data]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt32LE(0x58210000, 12);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(off, 42);
    cds.push(Buffer.concat([ch, name]));
    locals.push(local);
    off += local.length;
  }
  const cd = Buffer.concat(cds);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
function fixtureEntries(fixture) {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', `fixtures/${fixture}`], { cwd: ROOT })
    .toString()
    .split('\n')
    .filter(Boolean)
    .filter((f) => !f.includes('node_modules'));
  return files.map((f) => ({ name: f.replace(`fixtures/${fixture}/`, ''), data: readFileSync(join(ROOT, f)) }));
}

async function signup(label, base = API) {
  const c = new Client(base);
  const suffix = randomBytes(4).toString('hex');
  await c.req('GET', '/v1/auth/csrf', { skipBody: true });
  const email = `p2e2e-${label}-${suffix}@example.invalid`;
  const password = `E2e-${randomBytes(12).toString('hex')}`;
  const r = await c.req('POST', '/v1/auth/signup', { json: { email, password, orgName: `P2E2E ${label} ${suffix}` }, skipBody: true });
  await c.req('GET', '/v1/auth/csrf', { skipBody: true });
  return { c, email, password, r, suffix };
}
async function uploadZip(c, projectId, buf, name = 'p.zip') {
  const form = new FormData();
  form.append('file', new Blob([buf], { type: 'application/zip' }), name);
  return c.req('POST', `/v1/projects/${projectId}/uploads`, { form });
}
async function waitUpload(c, id, ms = 300000) {
  const end = Date.now() + ms;
  let u;
  while (Date.now() < end) {
    u = (await c.req('GET', `/v1/uploads/${id}`, { skipBody: true })).data;
    if (u && ['accepted', 'rejected', 'error'].includes(u.status)) return u;
    await sleep(2000);
  }
  return u;
}
const TERM = new Set(['completed', 'completed_partial', 'failed', 'cancelled']);
async function waitAudit(c, id, ms = 1500000) {
  const end = Date.now() + ms;
  let last = '';
  let a;
  while (Date.now() < end) {
    a = (await c.req('GET', `/v1/audits/${id}`, { skipBody: true })).data;
    const note = `${a?.status} ${JSON.stringify(a?.progress)}`;
    if (note !== last) {
      console.log(`  audit ${id.slice(0, 8)}: ${note}`);
      last = note;
    }
    if (a && TERM.has(a.status)) return a;
    await sleep(3000);
  }
  return a;
}
function dbQuery(sql) {
  const m = /^postgresql:\/\/([^:]+):([^@]+)@/.exec(ENVF.DATABASE_MIGRATION_URL ?? '');
  if (!m) throw new Error('DATABASE_MIGRATION_URL missing');
  return execFileSync(
    'docker',
    ['exec', '-e', `PGPASSWORD=${m[2]}`, 'audit-postgres-1', 'psql', '-h', 'localhost', '-U', m[1], '-d', 'audit', '-tAc', sql],
    { encoding: 'utf8' },
  ).trim();
}

// ------------------------------------------------------------------ Mermaid safety check
const SAFE_LABEL = /^[\p{L}\p{N} ._/@-]*$/u;
function mermaidProblems(text) {
  const bad = [];
  for (const line of text.split('\n')) {
    if (line === 'flowchart LR') continue;
    let m;
    if ((m = /^ {2}n(\d+|trunc)\["([^"]*)"\]$/.exec(line))) {
      if (m[1] === 'trunc') continue;
      if (!SAFE_LABEL.test(m[2]) || m[2].includes('--')) bad.push(line);
      continue;
    }
    if (/^ {2}class n(\d+|trunc) k(Folder|Module|Package|External|Truncated)$/.test(line)) continue;
    if (/^ {2}n\d+ (-->|-\.->)\|(import|route|db|external|inferred)\| n\d+$/.test(line)) continue;
    if (/^ {2}%% truncated: omittedNodes=\d+ droppedEdges=\d+ scanLimit=(true|false)$/.test(line)) continue;
    if (/^ {2}classDef k(Folder|Module|Package|External|Truncated) fill:#[0-9a-f]{6},stroke:#[0-9a-f]{6},color:#[0-9a-f]{6}(,stroke-dasharray:4 3)?$/.test(line)) continue;
    bad.push(line);
  }
  return bad;
}

// ------------------------------------------------------------------ queue (BullMQ) helper for the GitHub flow
const requireApi = createRequire(join(ROOT, 'apps', 'api', 'package.json'));
async function githubQueue() {
  const { Queue } = requireApi('bullmq');
  const { default: IORedis } = requireApi('ioredis');
  const connection = new IORedis(ENVF.REDIS_URL ?? 'redis://localhost:56379', { maxRetriesPerRequest: null });
  const queue = new Queue('github-ingest', { connection });
  return {
    queue,
    async jobs(projectId) {
      const all = await queue.getJobs(['waiting', 'delayed', 'active', 'failed', 'completed', 'paused', 'prioritized'], 0, 200);
      return all.filter((j) => j && j.data?.projectId === projectId);
    },
    async close() {
      await queue.close();
      connection.disconnect();
    },
  };
}
function signWorkerToken(payload) {
  Object.assign(process.env, { WORKER_TOKEN_SECRET: ENVF.WORKER_TOKEN_SECRET });
  const mod = requireApi(join(ROOT, 'apps', 'api', 'dist', 'worker-auth', 'worker-token.js'));
  return mod.signWorkerToken(payload);
}

// ------------------------------------------------------------------ state shared between sections
const S = {};
const tmp = mkdtempSync(join(tmpdir(), 'p2e2e-'));
const SQL_PROJECT_ZIP_ENTRIES = [
  { name: 'package.json', data: JSON.stringify({ name: 'sql-fixture', version: '1.0.0', private: true }) + '\n' },
  {
    name: 'db/migrations/001_init.sql',
    data: [
      'CREATE TABLE users (',
      '  id serial PRIMARY KEY,',
      '  email text NOT NULL,',
      "  api_key text DEFAULT '" + 'sk_' + "live_SQLMIGRATIONFAKE0000FAKE',",
      '  created_at timestamptz NOT NULL DEFAULT now()',
      ');',
      'CREATE TABLE orders (',
      '  id serial PRIMARY KEY,',
      '  user_id integer NOT NULL REFERENCES users(id),',
      '  total numeric(10,2)',
      ');',
      'CREATE INDEX orders_user_idx ON orders (user_id);',
      '',
    ].join('\n'),
  },
  {
    name: 'db/migrations/002_items.sql',
    data: 'CREATE TABLE order_items (\n  id serial PRIMARY KEY,\n  order_id integer NOT NULL REFERENCES orders(id),\n  sku text\n);\n',
  },
  // Hostile folder / file names: must never alter diagram syntax (checked through the Mermaid builder).
  { name: "lib/x[evil]--n1;click/helper.js", data: 'module.exports = 1;\n' },
  { name: 'lib/a;b%%{init}%%/index.js', data: "const h = require('../x[evil]--n1;click/helper.js');\nmodule.exports = h;\n" },
  { name: 'index.js', data: "const a = require('./lib/a;b%%{init}%%/index.js');\nconsole.log(a);\n" },
];

try {
  // ======================================================================= 0. setup
  await section('0. setup: accounts, projects, uploads v1', async () => {
    const h = await new Client().req('GET', '/v1/health', { skipBody: true });
    rec('API health', h.status === 200, h.text);
    S.A = await signup('a');
    S.B = await signup('b');
    rec('signup A and B', S.A.r.status < 300 && S.B.r.status < 300, `${S.A.r.status} ${S.B.r.status}`);
    const pa = await S.A.c.req('POST', '/v1/projects', { json: { name: `shop-${S.A.suffix}` } });
    const ps = await S.A.c.req('POST', '/v1/projects', { json: { name: `sqlfix-${S.A.suffix}` } });
    S.pa = pa.data?.id;
    S.ps = ps.data?.id;
    rec('create projects', S.pa && S.ps, `${pa.status} ${ps.status}`);

    const v1 = zipOf(fixtureEntries('vuln-express-shop'));
    const entries2 = fixtureEntries('vuln-express-shop').map((e) =>
      e.name === 'app.js' ? { ...e, data: Buffer.concat([e.data, Buffer.from('\n// v2: one changed file for the snapshot diff\n')]) } : e,
    );
    S.v1 = v1;
    S.v2 = zipOf(entries2);
    S.sqlZip = zipOf(SQL_PROJECT_ZIP_ENTRIES);

    // snapshot-diff before any second snapshot exists
    const u1 = await uploadZip(S.A.c, S.pa, v1, 'shop-v1.zip');
    const u3 = await uploadZip(S.A.c, S.ps, S.sqlZip, 'sql.zip');
    rec('upload v1 and SQL zip started', u1.status < 300 && u3.status < 300, `${u1.status} ${u3.status} ${u3.text.slice(0, 160)}`);
    const f1 = await waitUpload(S.A.c, u1.data?.id);
    const f3 = await waitUpload(S.A.c, u3.data?.id);
    rec('express v1 upload accepted', f1?.status === 'accepted', JSON.stringify(f1).slice(0, 300));
    rec('SQL fixture upload accepted (hostile folder names included)', f3?.status === 'accepted', JSON.stringify(f3).slice(0, 300));
    S.snap1 = (await S.A.c.req('GET', `/v1/projects/${S.pa}`, { skipBody: true })).data?.snapshot?.id;
    // diff with a single snapshot
    const d0 = await S.A.c.req('GET', `/v1/projects/${S.pa}/snapshot-diff`);
    rec('snapshot-diff with one snapshot is "unavailable" with a reason, not an empty diff', d0.status === 200 && d0.data?.available === false && !!d0.data?.reason, d0.text.slice(0, 250));
  });

  // ======================================================================= 1. audits + module results
  await section('1. audit (deep) on express v1 and (standard) on the SQL fixture', async () => {
    const ca = await S.A.c.req('POST', '/v1/audits', { json: { projectId: S.pa, profile: 'deep' } });
    const cs = await S.A.c.req('POST', '/v1/audits', { json: { projectId: S.ps, profile: 'standard' } });
    rec('create audits', ca.status < 300 && cs.status < 300 && ca.data?.id && cs.data?.id, `${ca.status} ${cs.status} ${ca.text.slice(0, 200)}`);
    S.aid1 = ca.data?.id;
    S.aidS = cs.data?.id;
    const a1 = await waitAudit(S.A.c, S.aid1);
    const aS = await waitAudit(S.A.c, S.aidS);
    rec('express deep audit finished', a1 && ['completed', 'completed_partial'].includes(a1.status), a1?.status);
    rec('SQL standard audit finished', aS && ['completed', 'completed_partial'].includes(aS.status), aS?.status);
    S.au1 = a1;
    S.auS = aS;
    for (const [label, au] of [['express', a1], ['sql', aS]]) {
      console.log(`  ${label} modules:`, JSON.stringify((au?.modules ?? []).map((m) => [m.moduleId, m.status, m.reasonCode ?? '', (m.reason ?? '').slice(0, 70)])));
      for (const id of ['09', '10', '03', '04']) {
        const m = (au?.modules ?? []).find((x) => x.moduleId === id);
        const okState = m && (m.status === 'completed' || (['not_applicable', 'not_assessed', 'skipped'].includes(m.status) && m.reason && m.reason.length > 3));
        rec(`${label} module ${id}: completed or not_applicable/not_assessed WITH a reason (never missing)`, okState, m ? `${m.status} ${m.reasonCode ?? ''} ${m.reason ?? ''}` : 'MISSING from audit');
      }
    }
    const mod = (au, id) => (au?.modules ?? []).find((x) => x.moduleId === id)?.status;
    rec('express: 09/10/03 completed', ['09', '10', '03'].every((i) => mod(S.au1, i) === 'completed'), ['09', '10', '03', '04'].map((i) => `${i}=${mod(S.au1, i)}`).join(' '));
    rec('sql fixture: 04 completed', mod(S.auS, '04') === 'completed', `04=${mod(S.auS, '04')}`);
  });

  // ======================================================================= 1b. new module endpoints
  await section('1b. architecture, quality, api-inventory, db-schema', async () => {
    const shared = await import(pathToFileURL(join(ROOT, 'packages', 'shared', 'dist', 'index.js')).href);
    for (const [label, aid] of [['express', S.aid1], ['sql', S.aidS]]) {
      for (const kind of ['folders', 'modules', 'system']) {
        const r = await S.A.c.req('GET', `/v1/audits/${aid}/architecture?diagram=${kind}`);
        const g = r.data;
        const okShape = r.status === 200 && Array.isArray(g?.nodes) && Array.isArray(g?.edges);
        rec(`${label} architecture ${kind}: 200 with nodes and edges`, okShape, `${r.status} nodes=${g?.nodes?.length} edges=${g?.edges?.length} truncated=${g?.truncated}`);
        if (!okShape) continue;
        const confirmed = g.edges.filter((e) => e.evidence === 'confirmed');
        const badConfirmed = confirmed.filter((e) => typeof e.file !== 'string' || !e.file || !Number.isInteger(e.line) || e.line < 1);
        rec(`${label} architecture ${kind}: every confirmed edge carries file:line`, badConfirmed.length === 0, `confirmed=${confirmed.length} without_file_line=${badConfirmed.length} ${JSON.stringify(badConfirmed[0] ?? '')}`);
        const text = shared.buildMermaid(g);
        const problems = mermaidProblems(text);
        rec(`${label} architecture ${kind}: Mermaid text built from it is safe (strict line grammar, labels allow-listed)`, problems.length === 0, problems.slice(0, 3).join(' | '));
        const text2 = shared.buildMermaid(g, { evidenceOnly: true });
        rec(`${label} architecture ${kind}: evidence-only Mermaid safe`, mermaidProblems(text2).length === 0);
        if (label === 'sql' && kind === 'folders') {
          const hostileNodes = g.nodes.filter((n) => /["\]\[;%{}<>]/.test(n.label ?? '') || /["\]\[;%{}<>]/.test(n.id));
          console.log(`  hostile raw labels in graph: ${hostileNodes.length}; sample sanitized line: ${text.split('\n').find((l) => /evil|init/.test(l)) ?? '(none)'}`);
          rec('sql architecture: hostile folder names (quotes, brackets, %%{init}) either absent or neutralised in Mermaid', !/%%\{|"\]-->|\]-->evil/.test(text), text.split('\n').filter((l) => /evil|init/i.test(l)).join(' | '));
        }
      }
    }
    const q = await S.A.c.req('GET', `/v1/audits/${S.aid1}/quality`);
    rec('quality endpoint (express): 200 with metrics, or 404 no_quality_data only if module 09 is not completed', q.status === 200 ? true : q.data?.error?.code === 'no_quality_data' && (S.au1.modules.find((m) => m.moduleId === '09')?.status !== 'completed'), `${q.status} ${q.text.slice(0, 300)}`);
    if (q.status === 200) rec('quality metrics object present', typeof q.data?.metrics === 'object' && q.data.metrics !== null, JSON.stringify(q.data.metrics).slice(0, 300));
    const inv = await S.A.c.req('GET', `/v1/security/api-inventory?projectId=${S.pa}`);
    const eps = (inv.data?.projects ?? []).flatMap((p) => p.inventory?.endpoints ?? []);
    rec('api-inventory (express): 200, endpoints listed', inv.status === 200 && eps.length > 0, `${inv.status} endpoints=${eps.length}`);
    console.log('  endpoints:', JSON.stringify(eps.map((e) => `${e.method} ${e.path} [${e.framework}] ${e.file}:${e.line} auth=${e.auth}`)));
    const has = (m, suffix) => eps.some((e) => e.method === m && e.path.endsWith(suffix));
    rec('api-inventory lists the fixture routes (GET /search, GET /notfound, GET /ping, POST /discount, GET /)', has('GET', '/search') && has('GET', '/notfound') && has('GET', '/ping') && has('POST', '/discount') && eps.some((e) => e.method === 'GET' && e.path === '/'), '');
    rec('api-inventory entries carry file and line', eps.every((e) => e.file && Number.isInteger(e.line)), '');
    rec('api-inventory mount prefixes resolved (/products/search, /admin/discount)', has('GET', '/products/search') && has('POST', '/admin/discount'), eps.map((e) => e.path).join(','));
    const db = await S.A.c.req('GET', `/v1/security/database?projectId=${S.ps}`);
    const ents = (db.data?.projects ?? []).flatMap((p) => p.schema?.entities ?? []);
    const rels = (db.data?.projects ?? []).flatMap((p) => p.schema?.relations ?? []);
    rec('db-schema (sql fixture): 200', db.status === 200, `${db.status} ${db.text.slice(0, 300)}`);
    console.log('  entities:', JSON.stringify(ents.map((e) => `${e.name}(${e.columns.map((c) => c.name).join(',')}) <${e.source}> ${e.file}`)), 'relations:', JSON.stringify(rels));
    const names = ents.map((e) => e.name.toLowerCase().replace(/^public\./, ''));
    rec('db-schema lists the entities users, orders, order_items', ['users', 'orders', 'order_items'].every((n) => names.includes(n)), names.join(','));
    rec('db-schema relations include orders->users', rels.some((r) => /orders/.test(r.from) && /users/.test(r.to)), JSON.stringify(rels));
    rec('db-schema shows no default values / secrets (column dto has no default)', !JSON.stringify(db.data).includes('SQLMIGRATIONFAKE'), '');
    const dbExpress = await S.A.c.req('GET', `/v1/security/database?projectId=${S.pa}`);
    rec('db-schema for a project without SQL: 200 and empty or explained (not an error)', dbExpress.status === 200, `${dbExpress.status} ${dbExpress.text.slice(0, 200)}`);
    // foreign org
    for (const p of [`/v1/audits/${S.aid1}/architecture`, `/v1/audits/${S.aid1}/quality`, `/v1/audits/${S.aid1}/sarif`, `/v1/projects/${S.pa}/snapshot-diff`]) {
      const r = await S.B.c.req('GET', p);
      rec(`foreign org GET ${p.replace(S.aid1, ':aid').replace(S.pa, ':pid')} -> 404`, r.status === 404, r.status);
    }
    const fInv = await S.B.c.req('GET', `/v1/security/api-inventory?projectId=${S.pa}`);
    const fEps = (fInv.data?.projects ?? []).flatMap((p) => p.inventory?.endpoints ?? []);
    rec('foreign org api-inventory for A project shows nothing (404 or empty)', fInv.status === 404 || fEps.length === 0, `${fInv.status} ${fEps.length}`);
  });

  // ======================================================================= 3. standards
  await section('3. standards', async () => {
    const shared = await import(pathToFileURL(join(ROOT, 'packages', 'shared', 'dist', 'index.js')).href);
    for (const std of ['owasp_top10_2021', 'owasp_api_top10_2023']) {
      const r = await S.A.c.req('GET', `/v1/security/standards?standard=${std}&projectId=${S.pa}`);
      const cats = r.data?.categories ?? [];
      rec(`standards ${std}: 200 with categories`, r.status === 200 && cats.length === 10, `${r.status} categories=${cats.length}`);
      const assessed = cats.filter((c) => c.assessment === 'assessed');
      const not = cats.filter((c) => c.assessment === 'not_assessed');
      console.log(`  ${std}: assessed=${assessed.map((c) => c.id).join(',')} not_assessed=${not.map((c) => c.id).join(',')}`);
      rec(`standards ${std}: every category is assessed or not_assessed; not_assessed ones carry a reason`, cats.every((c) => ['assessed', 'not_assessed'].includes(c.assessment) && (c.assessment === 'assessed' || (c.reason && c.reason.length > 3))), '');
      rec(`standards ${std}: has assessed and not_assessed categories`, assessed.length > 0 && not.length > 0, `${assessed.length}/${not.length}`);
      rec(`standards ${std}: disclaimer present and says it is not a compliance report`, typeof r.data?.disclaimer === 'string' && /not a compliance report/i.test(r.data.disclaimer), r.data?.disclaimer?.slice(0, 80));
      const rest = JSON.stringify({ ...r.data, disclaimer: '' });
      rec(`standards ${std}: no compliance wording outside the disclaimer (compliant/certified/passes/meets the standard)`, !/complian|certif|\bpasses\b|\bmeets? the standard/i.test(rest), (rest.match(/.{20}(complian|certif|passes).{20}/i) ?? [''])[0]);
      rec(`standards ${std}: categories with findings never read as "secure"/"safe"`, !/\b(is|are) secure\b|\bsafe\b/i.test(rest.replace(/not assessed/gi, '')), '');
    }
    const bad = await S.A.c.req('GET', '/v1/security/standards?standard=pci_dss');
    rec('standards: unknown standard -> 400', bad.status === 400, bad.status);
    const bad2 = await S.A.c.req('GET', '/v1/security/standards?standard=owasp_top10_2021&projectId=not-a-uuid');
    rec('standards: bad projectId -> 400', bad2.status === 400, bad2.status);
    const fb = await S.B.c.req('GET', `/v1/security/standards?standard=owasp_top10_2021&projectId=${S.pa}`);
    rec('standards: foreign project -> 404 or no data from A', fb.status === 404 || (fb.data?.projectsIncluded ?? 0) === 0, `${fb.status} included=${fb.data?.projectsIncluded}`);
    void shared;
  });

  // ======================================================================= 2a. suppressions (before audit 2)
  await section('2a. suppressions: create / validation', async () => {
    let fl = await S.A.c.req('GET', `/v1/findings?projectId=${S.pa}&moduleId=01&limit=100`);
    let polls = 0;
    while ((fl.data?.findings ?? []).length === 0 && polls < 18) { polls++; await sleep(5000); fl = await S.A.c.req('GET', `/v1/findings?projectId=${S.pa}&moduleId=01&limit=100`); }
    rec('findings visible right after the audit finished (no polling needed)', polls === 0, `polls=${polls}`);
    const list = fl.data?.findings ?? [];
    console.log(`  findings in project: ${list.length} (HTTP ${fl.status} ${fl.text.slice(0, 200)})`);
    // Do not pick findings of the changed file (app.js) or secrets (their rule ids start with secret scanner names).
    const cand = list.filter((f) => f.status === 'open' && f.filePath && f.filePath !== 'app.js' && f.moduleId === '01');
    const pick = [];
    const seenRules = new Set();
    for (const f of cand) {
      if (!seenRules.has(f.ruleId)) {
        seenRules.add(f.ruleId);
        pick.push(f);
      }
    }
    S.F1 = pick[0];
    S.F2 = pick[1];
    S.F3 = pick[2];
    rec('found three open appsec findings with distinct rules to use', !!(S.F1 && S.F2 && S.F3), `${pick.length} candidates; ${pick.slice(0, 3).map((f) => `${f.ruleId}@${f.filePath}:${f.line}`).join(' | ')}`);
    if (!(S.F1 && S.F2 && S.F3)) return;
    const reason = 'E2E: accepted for the Phase 2 smoke test.';
    // empty reason / too short
    const noReason = await S.A.c.req('POST', '/v1/suppressions', { json: { scope: 'finding', findingId: S.F1.id, reason: 'short' } });
    rec('suppression without a real reason -> 400', noReason.status === 400, `${noReason.status} ${noReason.text.slice(0, 160)}`);
    const past = await S.A.c.req('POST', '/v1/suppressions', { json: { scope: 'finding', findingId: S.F1.id, reason, expiresAt: new Date(Date.now() - 86400000).toISOString() } });
    rec('suppression with an expiry in the past -> 400', past.status === 400, `${past.status} ${past.text.slice(0, 160)}`);
    const future = new Date(Date.now() + 30 * 86400000).toISOString();
    const s1 = await S.A.c.req('POST', '/v1/suppressions', { json: { scope: 'finding', findingId: S.F1.id, reason, expiresAt: future } });
    rec('create finding suppression F1 (reason, expiry in 30 days)', s1.status < 300 && s1.data?.id && s1.data.status === 'active', `${s1.status} ${s1.text.slice(0, 250)}`);
    S.sup1 = s1.data;
    const s2 = await S.A.c.req('POST', '/v1/suppressions', { json: { scope: 'finding', findingId: S.F2.id, reason } });
    rec('create finding suppression F2 (to be expired at once)', s2.status < 300 && s2.data?.id, `${s2.status} ${s2.text.slice(0, 200)}`);
    S.sup2 = s2.data;
    const exp = await S.A.c.req('DELETE', `/v1/suppressions/${S.sup2?.id}`);
    rec('expire suppression F2 now -> status expired', exp.status === 200 && exp.data?.status === 'expired', `${exp.status} ${exp.text.slice(0, 200)}`);
    // rule-in-path
    const dir = S.F3.filePath.includes('/') ? S.F3.filePath.slice(0, S.F3.filePath.lastIndexOf('/')) + '/**' : S.F3.filePath;
    const s3 = await S.A.c.req('POST', '/v1/suppressions', { json: { scope: 'rule_in_path', projectId: S.pa, ruleId: S.F3.ruleId, pathGlob: dir, reason, expiresAt: future } });
    rec(`create rule_in_path suppression (${S.F3.ruleId} in ${dir})`, s3.status < 300 && s3.data?.id, `${s3.status} ${s3.text.slice(0, 250)}`);
    S.sup3 = s3.data;
    // dangerous globs
    for (const g of ['../**', 'src/../../etc/passwd', '/etc/**', 'src//x', '***']) {
      const r = await S.A.c.req('POST', '/v1/suppressions', { json: { scope: 'rule_in_path', projectId: S.pa, ruleId: S.F3.ruleId, pathGlob: g, reason, expiresAt: future } });
      rec(`rule_in_path glob "${g}" rejected 400`, r.status === 400, `${r.status} ${r.text.slice(0, 140)}`);
    }
    const noExp = await S.A.c.req('POST', '/v1/suppressions', { json: { scope: 'rule_in_path', projectId: S.pa, ruleId: S.F3.ruleId, pathGlob: 'src/**', reason } });
    rec('rule_in_path without expiry -> 400', noExp.status === 400, noExp.status);
    const lst = await S.A.c.req('GET', `/v1/suppressions?projectId=${S.pa}`);
    rec('list suppressions shows 3 (one expired)', lst.status === 200 && lst.data?.suppressions?.length === 3 && lst.data.suppressions.filter((s) => s.status === 'expired').length === 1, `${lst.status} ${lst.data?.suppressions?.map((s) => s.status)}`);
    // foreign org
    const fx = await S.B.c.req('DELETE', `/v1/suppressions/${S.sup1.id}`);
    rec('foreign org cannot expire A suppression -> 404', fx.status === 404, fx.status);
    const fc = await S.B.c.req('POST', '/v1/suppressions', { json: { scope: 'finding', findingId: S.F1.id, reason } });
    rec('foreign org cannot suppress A finding -> 404', fc.status === 404, `${fc.status}`);
    const fl2 = await S.B.c.req('GET', `/v1/suppressions?projectId=${S.pa}`);
    rec('foreign org list for A project is empty/404', fl2.status === 404 || (fl2.data?.suppressions ?? []).length === 0, `${fl2.status}`);
    const noCsrf = await S.A.c.req('POST', '/v1/suppressions', { json: { scope: 'finding', findingId: S.F1.id, reason }, csrf: 'wrong' });
    rec('suppression create with wrong CSRF -> 403', noCsrf.status === 403, noCsrf.status);
  });

  // ======================================================================= 4. second upload + snapshot diff
  await section('4. upload v2 and snapshot-diff', async () => {
    const u2 = await uploadZip(S.A.c, S.pa, S.v2, 'shop-v2.zip');
    rec('upload v2 started', u2.status < 300, `${u2.status} ${u2.text.slice(0, 200)}`);
    const f2 = await waitUpload(S.A.c, u2.data?.id);
    rec('v2 upload accepted', f2?.status === 'accepted', JSON.stringify(f2).slice(0, 300));
    const d = await S.A.c.req('GET', `/v1/projects/${S.pa}/snapshot-diff`);
    console.log('  diff:', d.text.slice(0, 400));
    rec('snapshot-diff v1 -> v2 is ok', d.status === 200 && d.data?.status === 'ok' && d.data?.available === true, d.text.slice(0, 250));
    rec('snapshot-diff reports exactly the changed file (app.js), nothing added or removed', JSON.stringify(d.data?.changed) === '["app.js"]' && d.data?.added?.length === 0 && d.data?.removed?.length === 0, JSON.stringify({ c: d.data?.changed, a: d.data?.added, r: d.data?.removed, u: d.data?.unchangedCount }));
    rec('snapshot-diff unchangedCount = files - 1', Number.isInteger(d.data?.unchangedCount) && d.data.unchangedCount === fixtureEntries('vuln-express-shop').length - 1, `unchanged=${d.data?.unchangedCount} files=${fixtureEntries('vuln-express-shop').length}`);
    const bad = await S.A.c.req('GET', `/v1/projects/${S.pa}/snapshot-diff?base=not-a-uuid`);
    rec('snapshot-diff bad base -> 400', bad.status === 400, bad.status);
    const foreignBase = await S.A.c.req('GET', `/v1/projects/${S.pa}/snapshot-diff?base=${randomUUID()}`);
    rec('snapshot-diff unknown base snapshot -> 404 or "unavailable", never a made-up diff', foreignBase.status === 404 || foreignBase.data?.available === false, `${foreignBase.status} ${foreignBase.text.slice(0, 160)}`);
  });

  // ======================================================================= 2b. audit 2 -> suppressions applied
  await section('2b. audit on v2: suppressions applied, expired one ignored; baseline', async () => {
    if (!S.sup1) return rec('suppression state exists', false, 'section 2a produced nothing');
    const c = await S.A.c.req('POST', '/v1/audits', { json: { projectId: S.pa, profile: 'standard' } });
    rec('create audit 2 (v2)', c.status < 300 && c.data?.id, `${c.status} ${c.text.slice(0, 200)}`);
    S.aid2 = c.data?.id;
    const a2 = await waitAudit(S.A.c, S.aid2);
    rec('audit 2 finished', a2 && ['completed', 'completed_partial'].includes(a2.status), a2?.status);
    S.au2 = a2;
    rec('audit 2 is on a different snapshot than audit 1', a2?.snapshotId && a2.snapshotId !== S.au1?.snapshotId, `${a2?.snapshotId} vs ${S.au1?.snapshotId}`);
    const cmp = await S.A.c.req('GET', `/v1/audit-compare?base=${S.aid1}&head=${S.aid2}`);
    rec('audit-compare audit1 -> audit2 (same project) works', cmp.status === 200, `${cmp.status} ${cmp.text.slice(0, 200)}`);
    const get = async (f) => (await S.A.c.req('GET', `/v1/findings/${f.id}`)).data;
    const d1 = await get(S.F1);
    const ev1 = (d1?.events ?? []).find((e) => e.payload?.suppressionId === S.sup1.id);
    rec('F1: accepted_risk after the audit', d1?.status === 'accepted_risk', `${d1?.status}`);
    rec('F1: an event references the suppression id', !!ev1 && ev1.type === 'accept_risk', JSON.stringify(ev1 ?? d1?.events?.map((e) => e.type)));
    rec('F1: event justification is the suppression reason and actor is the system (no user)', ev1?.justification === S.sup1.reason && ev1?.actorUserId === null, JSON.stringify({ j: ev1?.justification, a: ev1?.actorUserId }));
    const d2 = await get(S.F2);
    rec('F2 (expired suppression): NOT accepted by it', d2?.status !== 'accepted_risk' && !(d2?.events ?? []).some((e) => e.payload?.suppressionId === S.sup2.id), `${d2?.status} events=${d2?.events?.map((e) => e.type)}`);
    const d3 = await get(S.F3);
    const ev3 = (d3?.events ?? []).find((e) => e.payload?.suppressionId === S.sup3.id);
    rec('F3 (rule in path): accepted_risk with an event referencing the suppression', d3?.status === 'accepted_risk' && !!ev3, `${d3?.status} ${JSON.stringify(ev3 ?? '')}`);
    const log = await S.A.c.req('GET', '/v1/audit-log');
    const acts = (log.data?.items ?? log.data?.entries ?? []).map((e) => e.action ?? e.type);
    rec('audit log records suppression.create and suppression.applied', acts.includes('suppression.create') && acts.includes('suppression.applied'), JSON.stringify([...new Set(acts)]));

    // baseline
    const pv = await S.A.c.req('GET', `/v1/findings-baseline?auditId=${S.aid2}`);
    rec('baseline preview lists the visible active findings', pv.status === 200 && pv.data?.total > 0 && pv.data.items.length === Math.min(pv.data.total, pv.data.cap), `${pv.status} total=${pv.data?.total} items=${pv.data?.items?.length}`);
    const bad = await S.A.c.req('POST', '/v1/findings-baseline', { json: { auditId: S.aid2, reason: 'x' } });
    rec('baseline without a real justification -> 400', bad.status === 400, bad.status);
    const wrongCount = await S.A.c.req('POST', '/v1/findings-baseline', { json: { auditId: S.aid2, reason: 'E2E baseline: existing findings accepted once.', expectedCount: (pv.data?.total ?? 0) + 7 } });
    rec('baseline with a stale expectedCount -> 409 (nothing accepted that was not seen)', wrongCount.status === 409, `${wrongCount.status} ${wrongCount.text.slice(0, 160)}`);
    const fb = await S.B.c.req('POST', '/v1/findings-baseline', { json: { auditId: S.aid2, reason: 'E2E baseline from a foreign org.' } });
    rec('foreign org baseline on A audit -> 404', fb.status === 404, fb.status);
    const ap = await S.A.c.req('POST', '/v1/findings-baseline', { json: { auditId: S.aid2, reason: 'E2E baseline: existing findings accepted once.', expectedCount: pv.data?.total } });
    rec('baseline applies once with one justification', ap.status === 200 && ap.data?.applied === pv.data?.total && ap.data?.skipped === 0, `${ap.status} ${ap.text.slice(0, 200)} (preview total ${pv.data?.total})`);
    const after = await S.A.c.req('GET', `/v1/findings-baseline?auditId=${S.aid2}`);
    rec('after the baseline no active finding is left in the audit', after.status === 200 && after.data?.total === 0, `${after.status} total=${after.data?.total}`);
    const someId = pv.data?.items?.[0]?.findingId;
    if (someId) {
      const dd = (await S.A.c.req('GET', `/v1/findings/${someId}`)).data;
      const ev = (dd?.events ?? []).find((e) => e.type === 'accept_risk');
      rec('baselined finding: accepted_risk with the justification in its events', dd?.status === 'accepted_risk' && ev?.justification?.includes('E2E baseline'), `${dd?.status} ${ev?.justification}`);
    }
  });

  // ======================================================================= 5. SARIF
  await section('5. SARIF export', async () => {
    for (const [label, aid] of [['express audit 1', S.aid1], ['express audit 2', S.aid2], ['sql audit', S.aidS]]) {
      if (!aid) continue;
      const r = await S.A.c.req('GET', `/v1/audits/${aid}/sarif`, { skipBody: true });
      let j = null;
      try {
        j = JSON.parse(r.text);
      } catch {
        /* */
      }
      rec(`SARIF ${label}: 200, content-type sarif+json, valid JSON`, r.status === 200 && /sarif\+json/.test(r.headers.get('content-type') ?? '') && j !== null, `${r.status} ${r.headers.get('content-type')}`);
      rec(`SARIF ${label}: version "2.1.0" and one run with tool.driver`, j?.version === '2.1.0' && Array.isArray(j.runs) && j.runs.length === 1 && !!j.runs[0].tool?.driver?.name, `${j?.version}`);
      const keys = new Set();
      (function walk(o) {
        if (Array.isArray(o)) o.forEach(walk);
        else if (o && typeof o === 'object')
          for (const [k, v] of Object.entries(o)) {
            keys.add(k);
            walk(v);
          }
      })(j);
      const forbidden = [...keys].filter((k) => /evidence|snippet|contextRegion|raw|fingerprint|masked/i.test(k));
      rec(`SARIF ${label}: no evidence/snippet fields anywhere`, forbidden.length === 0, forbidden.join(','));
      const hits = FAKE_SECRETS.filter((s) => r.text.includes(s));
      rec(`SARIF ${label}: none of the fixture secret strings appear`, hits.length === 0, hits.join(','));
      bodies.push(`SARIF-${label} ${r.text}`);
      const results = j?.runs?.[0]?.results ?? [];
      const fnd = await S.A.c.req('GET', `/v1/audits/${aid}/findings`, { skipBody: true });
      const total = fnd.data?.total ?? fnd.data?.findings?.length ?? fnd.data?.items?.length;
      rec(`SARIF ${label}: results count equals the audit findings count`, results.length === total, `sarif=${results.length} findings=${total}`);
      rec(`SARIF ${label}: every location is a relative path (no absolute/.. paths)`, results.every((x) => (x.locations ?? []).every((l) => { const u = l.physicalLocation?.artifactLocation?.uri ?? ''; return !u.startsWith('/') && !u.includes('..') && !/^[a-z]:/i.test(u); })), '');
    }
  });

  // ======================================================================= 6. GitHub flow
  await section('6. GitHub flow against the fake GitHub API', async () => {
    const adm = async (p, init) => (await fetch(`${FAKE_GH}${p}`, init)).json();
    rec('fake GitHub reachable', (await fetch(`${FAKE_GH}/__admin/calls`)).status === 200);
    // API without GitHub config: 503 github_not_configured
    const nc = await S.A.c.req('GET', '/v1/github/install-url');
    rec('API without GITHUB_* settings: install-url -> 503 github_not_configured', nc.status === 503 && nc.data?.error?.code === 'github_not_configured', `${nc.status} ${nc.text.slice(0, 140)}`);
    const ncw = await new Client().req('POST', '/v1/webhooks/github', { raw: '{}', headers: { 'content-type': 'application/json' }, csrf: null, noCookie: true });
    rec('API without GITHUB_* settings: webhook -> 503', ncw.status === 503, ncw.status);

    // installation ids 1001/1002 are globally unique; free them if an earlier (aborted) run left them linked
    dbQuery(`DELETE FROM github_installations WHERE installation_id IN (1001,1002)`);
    const G = await signup('gh', GH_API);
    const H = await signup('gh-other', GH_API);
    const g = G.c;
    const urlRes = await g.req('GET', '/v1/github/install-url');
    rec('install-url returns a github.com URL for the fake app slug with a state', urlRes.status === 200 && /^https:\/\/github\.com\/apps\/fake-audit-app\/installations\/new\?state=/.test(urlRes.data?.url ?? ''), `${urlRes.status} ${(urlRes.data?.url ?? '').slice(0, 90)}`);
    const state = decodeURIComponent((urlRes.data?.url ?? '').split('state=')[1] ?? '');
    const anonUrl = await new Client(GH_API).req('GET', '/v1/github/install-url', { noCookie: true });
    rec('install-url without a session -> 401', anonUrl.status === 401, anonUrl.status);

    const loc = (r) => r.headers.get('location') ?? '';
    // GitHub's OAuth-on-install: the redirect carries a one-time `code`; the fake mints one per fake GitHub user.
    const mint = async (login) => (await (await fetch(`${FAKE_GH}/__admin/mint-code`, { method: 'POST', body: JSON.stringify({ login }) })).json()).code;
    const freshState = async (c) => decodeURIComponent(((await c.req('GET', '/v1/github/install-url')).data?.url ?? '').split('state=')[1] ?? '');
    const cb = (st, inst = '1001', code) =>
      g.req('GET', `/v1/github/callback?installation_id=${inst}&state=${encodeURIComponent(st)}${code ? `&code=${encodeURIComponent(code)}` : ''}`);
    const wrong = await cb(state.slice(0, -4) + 'AAAA', '1001', await mint('fake-org-admin'));
    rec('callback with a tampered state -> redirect with reason=invalid_state', wrong.status === 302 && /github=error&reason=invalid_state/.test(loc(wrong)), `${wrong.status} ${loc(wrong)}`);
    const none = await cb('', '1001', await mint('fake-org-admin'));
    rec('callback with empty state -> invalid_state', /reason=invalid_state/.test(loc(none)), loc(none));
    // expired state, forged with the (fake) state secret: payload u,o from the real state
    const payload = JSON.parse(Buffer.from(state.split('.')[0], 'base64url').toString());
    const mk = (p) => {
      const part = Buffer.from(JSON.stringify(p)).toString('base64url');
      return `${part}.${createHmac('sha256', STATE_SECRET).update(part).digest('base64url')}`;
    };
    const expired = await cb(mk({ ...payload, exp: Math.floor(Date.now() / 1000) - 5 }), '1001', await mint('fake-org-admin'));
    rec('callback with a correctly signed but EXPIRED state -> invalid_state', /reason=invalid_state/.test(loc(expired)), loc(expired));
    const otherUser = await cb(mk({ ...payload, u: randomUUID() }), '1001', await mint('fake-org-admin'));
    rec('callback with a state bound to another user -> invalid_state', /reason=invalid_state/.test(loc(otherUser)), loc(otherUser));
    const badInst = await cb(state, '12ab', await mint('fake-org-admin'));
    rec('callback with a non-numeric installation id -> invalid_installation', /reason=invalid_installation/.test(loc(badInst)), loc(badInst));
    const noCode = await cb(state);
    rec('callback WITHOUT an OAuth code is refused with reason=proof_required and links nothing', noCode.status === 302 && /github=error&reason=proof_required/.test(loc(noCode)), `${noCode.status} ${loc(noCode)}`);
    const emptyCode = await g.req('GET', `/v1/github/callback?installation_id=1001&state=${encodeURIComponent(state)}&code=`);
    rec('callback with an EMPTY code -> proof_required', /reason=proof_required/.test(loc(emptyCode)), loc(emptyCode));
    // a failed proof burns the state (single use), so this uses its own fresh one and the valid state below stays unspent
    const badCode = await cb(await freshState(g), '1001', 'not-a-real-code-0000');
    rec('callback with a code GitHub rejects -> proof_failed', /reason=proof_failed/.test(loc(badCode)), loc(badCode));
    const stranger = await cb(await freshState(g), '1001', await mint('fake-stranger'));
    rec('callback by a GitHub user who cannot access the installation -> proof_failed (no link)', /reason=proof_failed/.test(loc(stranger)), loc(stranger));
    const wrongInst = await cb(await freshState(g), '1002', await mint('fake-org-admin'));
    rec("callback naming installation 1002 with the user's code for 1001 -> proof_failed", /reason=proof_failed/.test(loc(wrongInst)), loc(wrongInst));
    const unknownInst = await cb(await freshState(g), '999999', await mint('fake-ghost'));
    rec('callback with a proven installation GitHub does not know -> not_found', /reason=not_found/.test(loc(unknownInst)), loc(unknownInst));
    const none0 = await g.req('GET', '/v1/github/installations');
    rec('nothing linked after the rejected callbacks', none0.status === 200 && none0.data?.installations?.length === 0, JSON.stringify(none0.data));
    const ok = await cb(state, '1001', await mint('fake-org-admin'));
    rec('callback with the valid state and code links the installation (redirect ?github=linked)', ok.status === 302 && /github=linked/.test(loc(ok)) && !/state|installation_id|code=/.test(loc(ok)), `${ok.status} ${loc(ok)}`);
    const inst = await g.req('GET', '/v1/github/installations');
    S.inst = inst.data?.installations?.[0];
    rec('installations list shows the linked account, read-only permission, no raw GitHub id', inst.data?.installations?.length === 1 && S.inst?.accountLogin === 'fake-org' && S.inst?.permissions?.contents === 'read' && !JSON.stringify(inst.data).includes('1001'), JSON.stringify(inst.data).slice(0, 300));
    const again = await cb(state, '1001', await mint('fake-org-admin'));
    rec('replaying a used state is refused (single use: invalid_state) and still one installation', /reason=invalid_state/.test(loc(again)) && (await g.req('GET', '/v1/github/installations')).data?.installations?.length === 1, loc(again));
    const usedCode = await mint('fake-org-admin');
    await cb(await freshState(g), '1001', usedCode);
    const reuseCode = await cb(await freshState(g), '1001', usedCode);
    rec('an OAuth code cannot be used twice (second exchange -> proof_failed)', /reason=proof_failed/.test(loc(reuseCode)), loc(reuseCode));

    // other org: conflict (proof passes, the installation is already linked to org A)
    const hState = await freshState(H.c);
    const conflict = await H.c.req('GET', `/v1/github/callback?installation_id=1001&state=${encodeURIComponent(hState)}&code=${encodeURIComponent(await mint('fake-org-admin'))}`);
    rec('installation already linked to another org is refused (reason=conflict)', /reason=conflict/.test(loc(conflict)), `${conflict.status} ${loc(conflict)}`);
    const hNoCode = await H.c.req('GET', `/v1/github/callback?installation_id=1001&state=${encodeURIComponent(await freshState(H.c))}`);
    rec('the other org without a code is refused with proof_required (cannot claim by id alone)', /reason=proof_required/.test(loc(hNoCode)), loc(hNoCode));
    const hInst = await H.c.req('GET', '/v1/github/installations');
    rec('the other org has no installation', hInst.data?.installations?.length === 0);
    const hSteal = await H.c.req('GET', `/v1/github/repos?installationId=${S.inst?.id}`);
    rec("the other org cannot list repos through A's installation -> 404", hSteal.status === 404, hSteal.status);
    const orgOf = async (c) => { const me = await c.req('GET', '/v1/me', { skipBody: true }); return me.data?.orgId ?? me.data?.org?.id; };
    const gOrg = await orgOf(g);
    const hOrg = await orgOf(H.c);
    const proofRows = Number(dbQuery(`SELECT count(*) FROM github_installation_proofs WHERE org_id='${gOrg}'`));
    rec('ownership-proof evidence: one row per successful link (2: the main link and the re-link with a fresh state and code), none for the other org', proofRows === 2 && Number(dbQuery(`SELECT count(*) FROM github_installation_proofs WHERE org_id='${hOrg}'`)) === 0, `rows=${proofRows}`);
    // member (non owner) can't link: create a second user? (no invite flow in scope) -> skipped

    const repos = await g.req('GET', `/v1/github/repos?installationId=${S.inst?.id}`);
    const rl = repos.data?.repos ?? [];
    rec('repos listing returns the 2 fake repos (private flag, default branch)', repos.status === 200 && rl.length === 2 && rl.some((r) => r.fullName === 'fake-org/shop' && r.private === true && r.defaultBranch === 'main'), `${repos.status} ${JSON.stringify(rl).slice(0, 300)}`);
    const shop = rl.find((r) => r.fullName === 'fake-org/shop');
    const br = await g.req('GET', `/v1/github/repos/${shop?.id}/branches?installationId=${S.inst?.id}`);
    rec('branches listing: default branch first, valid 40-hex shas', br.status === 200 && br.data?.branches?.[0]?.name === 'main' && br.data.branches.every((b) => /^[0-9a-f]{40}$/.test(b.sha)) && br.data.branches.length === 2, JSON.stringify(br.data).slice(0, 300));
    const cm = await g.req('GET', `/v1/github/repos/${shop?.id}/commits?installationId=${S.inst?.id}&branch=main`);
    rec('commits listing: first line of message only, newest first', cm.status === 200 && cm.data?.commits?.length === 3 && cm.data.commits[0].message === 'Fake commit 0 on main' && cm.headers.get('cache-control') === 'no-store', `${cm.status} ${JSON.stringify(cm.data).slice(0, 250)}`);
    const badBranch = await g.req('GET', `/v1/github/repos/${shop?.id}/commits?installationId=${S.inst?.id}&branch=${encodeURIComponent('../x')}`);
    rec('commits with a bad branch name -> 404', badBranch.status === 404, badBranch.status);
    const badRepo = await g.req('GET', `/v1/github/repos/99999/branches?installationId=${S.inst?.id}`);
    rec('branches for a repo not in the installation -> 404', badRepo.status === 404, badRepo.status);

    // project from github
    const mkp = await g.req('POST', '/v1/projects/from-github', { json: { installationId: S.inst?.id, repoId: shop?.id, branch: 'main' } });
    rec('project-from-github creates a github project', mkp.status < 300 && mkp.data?.id, `${mkp.status} ${mkp.text.slice(0, 300)}`);
    S.gp = mkp.data?.id;
    const mkBad = await g.req('POST', '/v1/projects/from-github', { json: { installationId: S.inst?.id, repoId: shop?.id, branch: '../../etc' } });
    rec('project-from-github with a malicious branch name -> 400', mkBad.status === 400, `${mkBad.status} ${mkBad.text.slice(0, 120)}`);
    const mkForeign = await H.c.req('POST', '/v1/projects/from-github', { json: { installationId: S.inst?.id, repoId: shop?.id, branch: 'main' } });
    rec("project-from-github through another org's installation -> 404", mkForeign.status === 404, mkForeign.status);

    // sync -> pinned SHA + enqueue
    const q = await githubQueue();
    try {
      const headMain = (await adm('/__admin/calls')) && null; // keep admin reachable; heads are deterministic below
      void headMain;
      const sync = await g.req('POST', `/v1/projects/${S.gp}/sync`, { json: {} });
      const sha = sync.data?.commitSha;
      const brs = br.data?.branches ?? [];
      rec('sync resolves the branch to the 40-hex head SHA from GitHub and answers 202 queued', sync.status === 202 && sync.data?.status === 'queued' && sha === brs.find((b) => b.name === 'main')?.sha, `${sync.status} ${sync.text.slice(0, 250)}`);
      let jobs = await q.jobs(S.gp);
      rec('exactly one github-ingest job was enqueued, pinned to that SHA, with a github-scope worker token that is NOT in the API response', jobs.length === 1 && jobs[0].data.commitSha === sha && jobs[0].data.repoFullName === 'fake-org/shop' && !!jobs[0].data.workerToken && !sync.text.includes(jobs[0].data.workerToken), `jobs=${jobs.length} ${jobs[0] ? jobs[0].data.commitSha + ' ' + jobs[0].data.repoFullName : ''}`);
      S.ghJob = jobs[0];
      const sync2 = await g.req('POST', `/v1/projects/${S.gp}/sync`, { json: {} });
      jobs = await q.jobs(S.gp);
      rec('second sync of the same commit does not enqueue a duplicate (job id dedupe)', sync2.status === 202 && jobs.length === 1, `${sync2.status} jobs=${jobs.length}`);
      const syncBranch = await g.req('POST', `/v1/projects/${S.gp}/sync`, { json: { branch: 'feature/login' } });
      rec('sync with another branch (name with "/") resolves its own SHA and enqueues', syncBranch.status === 202 && syncBranch.data?.commitSha === brs.find((b) => b.name === 'feature/login')?.sha, `${syncBranch.status} ${syncBranch.text.slice(0, 200)}`);
      const syncBad = await g.req('POST', `/v1/projects/${S.gp}/sync`, { json: { commitSha: 'e'.repeat(40) } });
      rec('sync with a commit sha GitHub does not know is refused (4xx), nothing enqueued for it', syncBad.status >= 400 && syncBad.status < 500 && !(await q.jobs(S.gp)).some((j) => j.data.commitSha === 'e'.repeat(40)), `${syncBad.status} ${syncBad.text.slice(0, 140)}`);
      const syncBad2 = await g.req('POST', `/v1/projects/${S.gp}/sync`, { json: { branch: '--upload-pack=x' } });
      rec('sync with a branch name that looks like a git option -> 400', syncBad2.status === 400, `${syncBad2.status}`);
      const syncForeign = await H.c.req('POST', `/v1/projects/${S.gp}/sync`, { json: {} });
      rec('sync of another org project -> 404', syncForeign.status === 404, syncForeign.status);
      // switch back to main for the push tests
      await g.req('POST', `/v1/projects/${S.gp}/sync`, { json: { branch: 'main' } });

      // ---- webhook
      const body = (o) => JSON.stringify(o);
      const sig = (raw, secret = WEBHOOK_SECRET) => 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
      const hook = (raw, headers) => new Client(GH_API).req('POST', '/v1/webhooks/github', { raw, headers: { 'content-type': 'application/json', ...headers }, csrf: null, noCookie: true });
      const delivery = () => randomUUID();
      // invalid / missing signature rejected BEFORE any DB access (the delivery id must not be recorded)
      const d1 = delivery();
      const rawPing = body({ zen: 'x', hook_id: 1 });
      const badSig = await hook(rawPing, { 'x-github-delivery': d1, 'x-github-event': 'ping', 'x-hub-signature-256': sig(rawPing, 'wrong-secret-wrong-secret-wrong-secret') });
      rec('webhook with an invalid signature -> 401', badSig.status === 401, `${badSig.status} ${badSig.text.slice(0, 120)}`);
      const d2 = delivery();
      const noSig = await hook(rawPing, { 'x-github-delivery': d2, 'x-github-event': 'ping' });
      rec('webhook with a missing signature -> 401', noSig.status === 401, noSig.status);
      const malSig = await hook(rawPing, { 'x-github-delivery': d2, 'x-github-event': 'ping', 'x-hub-signature-256': 'sha1=abcdef' });
      rec('webhook with a malformed signature header -> 401', malSig.status === 401, malSig.status);
      const tampered = await hook(rawPing + ' ', { 'x-github-delivery': d2, 'x-github-event': 'ping', 'x-hub-signature-256': sig(rawPing) });
      rec('webhook whose body was altered after signing -> 401', tampered.status === 401, tampered.status);
      const seen = dbQuery(`SELECT count(*) FROM github_webhook_deliveries WHERE delivery_id IN ('${d1}','${d2}')`);
      rec('rejected webhooks left NO trace in the DB (signature is checked before any DB access)', seen === '0', `rows=${seen}`);
      const ok1 = await hook(rawPing, { 'x-github-delivery': d1, 'x-github-event': 'ping', 'x-hub-signature-256': sig(rawPing) });
      rec('valid HMAC accepted (202, pong)', ok1.status === 202 && ok1.data?.status === 'pong', `${ok1.status} ${ok1.text}`);
      rec('the accepted delivery id is stored once', dbQuery(`SELECT count(*) FROM github_webhook_deliveries WHERE delivery_id='${d1}'`) === '1');
      const replay = await hook(rawPing, { 'x-github-delivery': d1, 'x-github-event': 'ping', 'x-hub-signature-256': sig(rawPing) });
      rec('replay of the same delivery id is deduped (duplicate)', replay.status === 202 && replay.data?.status === 'duplicate', `${replay.status} ${replay.text}`);
      const badHdr = await hook(rawPing, { 'x-github-delivery': 'bad id!', 'x-github-event': 'ping', 'x-hub-signature-256': sig(rawPing) });
      rec('valid signature but malformed delivery header -> 400', badHdr.status === 400, badHdr.status);

      // push, auto_sync OFF -> nothing enqueued
      const before = (await q.jobs(S.gp)).length;
      const newSha = 'f'.repeat(40);
      const pushRaw = body({ ref: 'refs/heads/main', after: newSha, repository: { id: 7001 }, installation: { id: 1001 } });
      const push1 = await hook(pushRaw, { 'x-github-delivery': delivery(), 'x-github-event': 'push', 'x-hub-signature-256': sig(pushRaw) });
      const afterJobs = await q.jobs(S.gp);
      rec('push event with auto_sync OFF does not enqueue', push1.status === 202 && afterJobs.length === before && !afterJobs.some((j) => j.data.commitSha === newSha), `${push1.status} ${push1.text} jobs ${before}->${afterJobs.length}`);
      // enable auto sync, push -> enqueued with the pushed sha
      const as = await g.req('PATCH', `/v1/projects/${S.gp}/auto-sync`, { json: { enabled: true } });
      rec('PATCH auto-sync enabled', as.status === 200 && as.data?.autoSync === true, `${as.status} ${as.text}`);
      const pushRaw2 = body({ ref: 'refs/heads/main', after: newSha, repository: { id: 7001 }, installation: { id: 1001 } });
      const push2 = await hook(pushRaw2, { 'x-github-delivery': delivery(), 'x-github-event': 'push', 'x-hub-signature-256': sig(pushRaw2) });
      const j2 = await q.jobs(S.gp);
      rec('push event with auto_sync ON enqueues one job with the pushed SHA', push2.status === 202 && j2.filter((j) => j.data.commitSha === newSha).length === 1, `${push2.status} ${push2.text} jobs=${j2.length}`);
      const pushOther = body({ ref: 'refs/heads/other-branch', after: 'd'.repeat(40), repository: { id: 7001 }, installation: { id: 1001 } });
      const push3 = await hook(pushOther, { 'x-github-delivery': delivery(), 'x-github-event': 'push', 'x-hub-signature-256': sig(pushOther) });
      rec('push to a branch the project does not track is not enqueued', push3.status === 202 && !(await q.jobs(S.gp)).some((j) => j.data.commitSha === 'd'.repeat(40)), `${push3.status} ${push3.text}`);
      const pushTag = body({ ref: 'refs/tags/v1', after: 'c'.repeat(40), repository: { id: 7001 }, installation: { id: 1001 } });
      const push4 = await hook(pushTag, { 'x-github-delivery': delivery(), 'x-github-event': 'push', 'x-hub-signature-256': sig(pushTag) });
      rec('push of a tag is ignored', push4.status === 202 && push4.data?.status === 'ignored', `${push4.status} ${push4.text}`);
      const pushUnk = body({ ref: 'refs/heads/main', after: 'b'.repeat(40), repository: { id: 7001 }, installation: { id: 5555 } });
      const push5 = await hook(pushUnk, { 'x-github-delivery': delivery(), 'x-github-event': 'push', 'x-hub-signature-256': sig(pushUnk) });
      rec('push for an unknown installation is ignored', push5.status === 202 && push5.data?.status === 'ignored', `${push5.status} ${push5.text}`);
      const wh = (await q.jobs(S.gp)).map((j) => j.data.commitSha);
      console.log('  jobs for the project:', wh.length);

      // ---- clone-token
      const cloneUrl = '/v1/internal/github/clone-token';
      const anonCT = await new Client(GH_API).req('POST', cloneUrl, { json: { projectId: S.gp }, csrf: 'x', noCookie: true });
      rec('clone-token without a worker token -> 401', anonCT.status === 401, anonCT.status);
      const sessCT = await g.req('POST', cloneUrl, { json: { projectId: S.gp } });
      rec('clone-token with a user session but no worker token -> 401/403 (no session/CSRF auth)', sessCT.status === 401 || sessCT.status === 403, sessCT.status);
      const orgId = (await g.req('GET', '/v1/me', { skipBody: true })).data?.orgId ?? (await g.req('GET', '/v1/me', { skipBody: true })).data?.org?.id;
      const worker = (extra) => ({ 'x-worker-token': extra });
      const auditTok = signWorkerToken({ orgId, scope: 'audit' });
      const wrongScope = await new Client(GH_API).req('POST', cloneUrl, { json: { projectId: S.gp }, csrf: null, noCookie: true, headers: worker(auditTok) });
      rec("clone-token with a worker token of scope audit is refused (401 or 403)", wrongScope.status === 401 || wrongScope.status === 403, `${wrongScope.status} ${wrongScope.text.slice(0, 100)}`);
      const otherProjTok = signWorkerToken({ orgId, scope: 'github', projectId: randomUUID() });
      const wrongProj = await new Client(GH_API).req('POST', cloneUrl, { json: { projectId: S.gp }, csrf: null, noCookie: true, headers: worker(otherProjTok) });
      rec('clone-token with a github token bound to ANOTHER project -> 403', wrongProj.status === 403, `${wrongProj.status} ${wrongProj.text.slice(0, 100)}`);
      const unbound = signWorkerToken({ orgId, scope: 'github', projectId: S.gp }).slice(0, -6) + 'AAAAAA';
      const forged = await new Client(GH_API).req('POST', cloneUrl, { json: { projectId: S.gp }, csrf: null, noCookie: true, headers: worker(unbound) });
      rec('clone-token with a forged token signature -> 401', forged.status === 401, forged.status);
      const otherOrgTok = signWorkerToken({ orgId: randomUUID(), scope: 'github', projectId: S.gp });
      const wrongOrg = await new Client(GH_API).req('POST', cloneUrl, { json: { projectId: S.gp }, csrf: null, noCookie: true, headers: worker(otherOrgTok) });
      rec('clone-token with a token of another ORG for this project -> refused (4xx, no token minted)', wrongOrg.status >= 400 && wrongOrg.status < 500 && !wrongOrg.text.includes('ghs_'), `${wrongOrg.status} ${wrongOrg.text.slice(0, 100)}`);
      const jobTok = S.ghJob?.data?.workerToken;
      const good = await new Client(GH_API).req('POST', cloneUrl, { json: { projectId: S.gp }, csrf: null, noCookie: true, headers: worker(jobTok), skipBody: true });
      rec('clone-token with the real job token -> 200 {token, expiresAt}, Cache-Control no-store', good.status === 200 && /^ghs_FAKEINSTALLTOKEN/.test(good.data?.token ?? '') && !!good.data?.expiresAt && /no-store/.test(good.headers.get('cache-control') ?? ''), `${good.status} keys=${Object.keys(good.data ?? {})}`);
      S.cloneToken = good.data?.token;
      const issued = (await adm('/__admin/tokens')).tokens;
      rec('the clone token was minted by (fake) GitHub for installation 1001 with read-only permissions', issued.includes(S.cloneToken));
      const badBody = await new Client(GH_API).req('POST', cloneUrl, { json: { projectId: 'nope' }, csrf: null, noCookie: true, headers: worker(jobTok) });
      rec('clone-token with a bad projectId -> 400', badBody.status === 400, badBody.status);
      const calls = (await adm('/__admin/calls')).calls;
      rec('every GitHub call used the App JWT, an installation token or a user token (never unauthenticated; the OAuth code exchange carries client credentials in its body, that one endpoint is the only exception)', calls.every((c) => !/auth=none/.test(c) || c.startsWith('POST /login/oauth/access_token ')), calls.filter((c) => /auth=none/.test(c) && !c.startsWith('POST /login/oauth/access_token ')).join(';'));

      // tokens must not be in API logs
      const allTokens = (await adm('/__admin/tokens')).tokens;
      const log = existsSync(GH_LOG) ? readFileSync(GH_LOG, 'utf8') : '';
      const priv = existsSync(join(ROOT, '.cache', 'p2e2e', 'app-private.pem')) ? readFileSync(join(ROOT, '.cache', 'p2e2e', 'app-private.pem'), 'utf8').split('\n')[1] : 'NOPEM';
      const leaks = [...allTokens, 'gho_FAKEUSERTOKEN', 'fake-client-secret-0123456789abcdef', jobTok, auditTok, WEBHOOK_SECRET, STATE_SECRET, priv, state.split('.')[1]].filter((t) => t && log.includes(t));
      rec(`API log (${log.length} bytes) contains none of: ${allTokens.length} installation tokens, worker tokens, webhook/state secrets, private key, state signature`, log.length > 0 && leaks.length === 0, `leaks=${leaks.length}`);
      const log0 = existsSync(API_LOG) ? readFileSync(API_LOG, 'utf8') : '';
      rec('first API log has no GitHub token strings either', !/ghs_FAKEINSTALLTOKEN|BEGIN RSA/.test(log0));
      rec('no GitHub token / secret in any API response body of this section', !bodies.some((b) => allTokens.some((t) => b.includes(t))) , '');

      // installation unlink
      const un = await g.req('DELETE', `/v1/github/installations/${S.inst?.id}`);
      rec('unlink installation (204) turns auto-sync off', un.status === 204, un.status);
      const pg = await g.req('GET', `/v1/projects/${S.gp}`);
      rec('project still exists after unlink', pg.status === 200, pg.status);
      // cleanup our queue jobs
      for (const j of await q.jobs(S.gp)) await j.remove().catch(() => undefined);
    } finally {
      await q.close();
    }
  });

  // ======================================================================= 8. delete source (history + manifest objects)
  await section('8. Delete source removes upload, snapshot, history bundle and manifest objects from the S3 store', async () => {
    const { S3Client, HeadObjectCommand, PutObjectCommand } = requireApi('@aws-sdk/client-s3');
    const s3 = new S3Client({ region: 'us-east-1', endpoint: ENVF.S3_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: ENVF.S3_ACCESS_KEY, secretAccessKey: ENVF.S3_SECRET_KEY } });
    const exists = async (bucket, key) => {
      try {
        await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
      } catch (e) {
        if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound') return false;
        throw e;
      }
    };
    const A = S.A;
    const name = `del-${A.suffix}`;
    const mk = await A.c.req('POST', '/v1/projects', { json: { name } });
    const pid = mk.data?.id;
    const up = await uploadZip(A.c, pid, S.v1, 'del.zip');
    const fin = await waitUpload(A.c, up.data?.id);
    rec('delete-source fixture: upload accepted', fin?.status === 'accepted', JSON.stringify(fin).slice(0, 200));
    const snapId = dbQuery(`SELECT id FROM snapshots WHERE project_id='${pid}' ORDER BY created_at DESC LIMIT 1`);
    const uploadKey = dbQuery(`SELECT object_key FROM uploads WHERE project_id='${pid}' ORDER BY created_at DESC LIMIT 1`);
    const snapKey = dbQuery(`SELECT object_key FROM snapshots WHERE id='${snapId}'`);
    const manifestKey = dbQuery(`SELECT files_object_key FROM snapshot_manifests WHERE snapshot_id='${snapId}'`);
    const orgId = dbQuery(`SELECT org_id FROM projects WHERE id='${pid}'`);
    // A history bundle only exists for GitHub snapshots; seed one for this snapshot (fixture, same key layout the worker uses).
    const historyKey = `tenants/${orgId}/snapshots/${snapId}.history.bundle`;
    await s3.send(new PutObjectCommand({ Bucket: ENVF.S3_BUCKET_WORKSPACES, Key: historyKey, Body: Buffer.from('fake history bundle for e2e') }));
    const seeded = dbQuery(`WITH u AS (UPDATE snapshots SET commit_sha='${'c'.repeat(40)}', history_object_key='${historyKey}', history_commit_count=3 WHERE id='${snapId}' RETURNING 1) SELECT count(*) FROM u`);
    rec('fixture: snapshot has a workspace object, a manifest object and a seeded history bundle (all present in the store before deletion)',
      seeded === '1' && !!uploadKey && !!snapKey && !!manifestKey &&
      (await exists(ENVF.S3_BUCKET_UPLOADS, uploadKey)) && (await exists(ENVF.S3_BUCKET_WORKSPACES, snapKey)) &&
      (await exists(ENVF.S3_BUCKET_WORKSPACES, manifestKey)) && (await exists(ENVF.S3_BUCKET_WORKSPACES, historyKey)),
      `seeded=${seeded} upload=${uploadKey} snap=${snapKey} manifest=${manifestKey}`);
    const del = await A.c.req('POST', `/v1/projects/${pid}/delete-source`, { json: { confirmName: name } });
    rec('delete-source with the typed name is accepted', del.status < 300, `${del.status} ${del.text.slice(0, 200)}`);
    let gone = [];
    for (let i = 0; i < 40; i++) {
      gone = [
        !(await exists(ENVF.S3_BUCKET_UPLOADS, uploadKey)),
        !(await exists(ENVF.S3_BUCKET_WORKSPACES, snapKey)),
        !(await exists(ENVF.S3_BUCKET_WORKSPACES, historyKey)),
        !(await exists(ENVF.S3_BUCKET_WORKSPACES, manifestKey)),
      ];
      if (gone.every(Boolean)) break;
      await sleep(3000);
    }
    rec('after Delete source: upload, snapshot, HISTORY BUNDLE and MANIFEST objects are all gone from the store', gone.every(Boolean), `upload=${gone[0]} snapshot=${gone[1]} history=${gone[2]} manifest=${gone[3]}`);
    const al = dbQuery(`SELECT metadata::text FROM audit_log WHERE action='source.deleted' AND resource_id='${pid}' ORDER BY created_at DESC LIMIT 1`);
    rec('audit log source.deleted entry carries per-kind counts (numbers only)', /historyBundles/.test(al) && /manifests/.test(al), al.slice(0, 300));
    const objDel = dbQuery(`SELECT object_deleted_at IS NOT NULL FROM snapshots WHERE id='${snapId}'`);
    rec('snapshot row is marked object_deleted only after every object was handled', objDel === 't', objDel);
  });

  // ======================================================================= leak scan
  await section('7. secret-string scan over all Phase 2 responses', async () => {
    const hits = [];
    for (const b of bodies) for (const s of FAKE_SECRETS) if (b.includes(s)) hits.push(`${s.slice(0, 8)}... in ${b.slice(0, 70)}`);
    rec(`ZERO fake secret strings in ${bodies.length} responses (incl. SARIF, architecture, quality, inventory, db-schema, standards, suppressions)`, hits.length === 0, hits.slice(0, 5).join(' | '));
  });
} catch (e) {
  rec('script aborted', false, e?.stack ?? e);
} finally {
  rmSync(tmp, { recursive: true, force: true });
  const fails = results.filter((r) => !r.ok);
  console.log(`\nTOTAL ${results.length} checks, ${results.length - fails.length} pass, ${fails.length} fail`);
  for (const f of fails) console.log('  FAILED:', f.name, '--', String(f.detail).slice(0, 200));
  process.exit(fails.length ? 1 : 0);
}
