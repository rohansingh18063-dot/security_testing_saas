#!/usr/bin/env node
// End-to-end smoke test of the real stack (r2-e2e). Node 24, no deps. Prints step status lines.
// Usage: node scripts/e2e-smoke.mjs   (API must run on API_URL, default http://localhost:4000)
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE_SECRETS = [
  'AKIAIOSFODNN7EXAMPLE',
  'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  'ghp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE0000',
  'fake-jwt-signing-secret-9f8e7d6c5b4a39281706f5e4d3c2b1a0',
  'fake-flask-secret-key-0123456789abcdef',
  'FAKE-Passw0rd-for-fixture-only',
  'pay-live-FAKEFAKEFAKEFAKE0000',
];
const bodies = []; // every response text (except the report/sbom downloads which are checked separately)
const results = [];

class Client {
  constructor() {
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
  async req(method, path, { json, form, csrf, headers: extra, noCookie } = {}) {
    const headers = { ...(extra ?? {}) };
    if (!noCookie) headers.cookie = this.cookie();
    if (method !== 'GET') headers['x-csrf-token'] = csrf ?? this.jar.get('audit_csrf') ?? '';
    let body;
    if (json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (form) body = form;
    let res;
    try { res = await fetch(`${API}${path}`, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(90000) }); } catch (e) { console.log('  FETCH ERROR', method, path, e?.cause?.code ?? e?.cause?.message ?? e?.name); throw e; }
    this.store(res);
    const text = await res.text();
    if (!/\/(download|sbom)/.test(path.split('?')[0]) && !path.includes('export.csv')) bodies.push(`${method} ${path} ${text}`);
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
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + String(detail).slice(0, 300) : ''}`);
  return ok;
}

// minimal stored-zip writer with arbitrary entry names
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
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8);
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

function gitZip(tmp, fixture) {
  const out = join(tmp, `${fixture}.zip`);
  // fixtures are untracked in git, so zip the working tree through a node walk (skip node_modules)
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', `fixtures/${fixture}`], { cwd: ROOT })
    .toString()
    .split('\n')
    .filter(Boolean)
    .filter((f) => !f.includes('node_modules'));
  const entries = files.map((f) => ({ name: f.replace(`fixtures/${fixture}/`, ''), data: readFileSync(join(ROOT, f)) }));
  writeFileSync(out, zipOf(entries));
  return out;
}

async function signup(label) {
  const c = new Client();
  const suffix = randomBytes(4).toString('hex');
  await c.req('GET', '/v1/auth/csrf');
  const email = `e2e-${label}-${suffix}@example.invalid`;
  const password = `E2e-${randomBytes(12).toString('hex')}`;
  const r = await c.req('POST', '/v1/auth/signup', { json: { email, password, orgName: `E2E ${label} ${suffix}` } });
  await c.req('GET', '/v1/auth/csrf');
  return { c, email, password, r, suffix };
}

async function uploadZip(c, projectId, path, name = 'p.zip') {
  const form = new FormData();
  form.append('file', new Blob([readFileSync(path)], { type: 'application/zip' }), name);
  return c.req('POST', `/v1/projects/${projectId}/uploads`, { form });
}
async function waitUpload(c, id, ms = 240000) {
  const end = Date.now() + ms;
  let u;
  while (Date.now() < end) {
    u = (await c.req('GET', `/v1/uploads/${id}`)).data;
    if (u && ['accepted', 'rejected', 'error'].includes(u.status)) return u;
    await sleep(2000);
  }
  return u;
}

const tmp = mkdtempSync(join(tmpdir(), 'e2e-'));
try {
  // health
  const anon = new Client();
  const h = await anon.req('GET', '/v1/health');
  rec('GET /v1/health', h.status === 200, h.text);

  // signup / login / csrf
  const A = await signup('a');
  rec('signup A', A.r.status < 300, `${A.r.status} ${A.r.text.slice(0, 150)}`);
  const me = await A.c.req('GET', '/v1/me');
  rec('GET /v1/me with session', me.status === 200, me.status);
  const out = await A.c.req('POST', '/v1/auth/logout');
  rec('logout', out.status < 300, out.status);
  const me2 = await A.c.req('GET', '/v1/me');
  rec('/v1/me after logout is 401', me2.status === 401, me2.status);
  await A.c.req('GET', '/v1/auth/csrf');
  const login = await A.c.req('POST', '/v1/auth/login', { json: { email: A.email, password: A.password } });
  rec('login', login.status < 300, `${login.status} ${login.text.slice(0, 150)}`);
  await A.c.req('GET', '/v1/auth/csrf');
  const badLogin = await new Client().req('POST', '/v1/auth/login', { json: { email: A.email, password: 'wrong-password-123' } });
  rec('wrong password rejected (401)', badLogin.status === 401 || badLogin.status === 403, badLogin.status);

  // negative: CSRF
  const badCsrf = await A.c.req('POST', '/v1/projects', { json: { name: 'x-csrf' }, csrf: 'wrong-token' });
  rec('wrong CSRF -> 403', badCsrf.status === 403, `${badCsrf.status} ${badCsrf.text.slice(0, 120)}`);
  const noCsrf = await A.c.req('POST', '/v1/projects', { json: { name: 'x-csrf' }, csrf: '' });
  rec('missing CSRF -> 403', noCsrf.status === 403, noCsrf.status);

  // project
  const projName = `shop-${A.suffix}`;
  const proj = await A.c.req('POST', '/v1/projects', { json: { name: projName } });
  rec('create project', proj.status < 300 && proj.data?.id, `${proj.status} ${proj.text.slice(0, 200)}`);
  const pid = proj.data?.id;
  const proj2 = await A.c.req('POST', '/v1/projects', { json: { name: `flask-${A.suffix}` } });
  const pid2 = proj2.data?.id;

  // second user: foreign access
  const B = await signup('b');
  const fp = await B.c.req('GET', `/v1/projects/${pid}`);
  rec('foreign org project -> 404', fp.status === 404, fp.status);

  // hostile zip
  const hz = join(tmp, 'hostile.zip');
  writeFileSync(hz, zipOf([{ name: 'ok.txt', data: 'fine\n' }, { name: '../evil', data: 'x' }]));
  const hu = await uploadZip(A.c, pid, hz, 'hostile.zip');
  rec('hostile upload accepted for processing', hu.status < 300, `${hu.status} ${hu.text.slice(0, 200)}`);
  if (hu.data?.id) {
    const f = await waitUpload(A.c, hu.data.id);
    rec('hostile ZIP rejected with path_traversal', f?.status === 'rejected' && f?.rejectionCode === 'path_traversal', JSON.stringify({ s: f?.status, c: f?.rejectionCode }));
    const fpu = await B.c.req('GET', `/v1/uploads/${hu.data.id}`);
    rec('foreign upload -> 404', fpu.status === 404, fpu.status);
  }
  const nz = join(tmp, 'notzip.zip');
  writeFileSync(nz, 'this is not a zip at all');
  const nu = await uploadZip(A.c, pid, nz, 'notzip.zip');
  rec('not-a-zip rejected synchronously with 400 not_a_zip', nu.status === 400 && nu.data?.error?.code === 'not_a_zip', nu.status);
  if (nu.data?.id) {
    const f = await waitUpload(A.c, nu.data.id);
    rec('not-a-zip rejected with not_a_zip', f?.status === 'rejected' && f?.rejectionCode === 'not_a_zip', JSON.stringify({ s: f?.status, c: f?.rejectionCode }));
  }

  // good uploads
  const z1 = gitZip(tmp, 'vuln-express-shop');
  const z2 = gitZip(tmp, 'vuln-flask-notes');
  const u1 = await uploadZip(A.c, pid, z1, 'shop.zip');
  const u2 = await uploadZip(A.c, pid2, z2, 'flask.zip');
  rec('upload express accepted for processing', u1.status < 300, `${u1.status} ${u1.text.slice(0, 200)}`);
  const f1 = await waitUpload(A.c, u1.data?.id);
  rec('express upload -> accepted', f1?.status === 'accepted', JSON.stringify(f1).slice(0, 300));
  const f2 = await waitUpload(A.c, u2.data?.id);
  rec('flask upload -> accepted', f2?.status === 'accepted', JSON.stringify(f2).slice(0, 300));
  if (f1?.status !== 'accepted') throw new Error('upload not accepted, stopping');

  // detection
  let det;
  for (let i = 0; i < 60; i++) {
    det = await A.c.req('GET', `/v1/projects/${pid}/detection`);
    if (det.status === 200 && det.data?.detection) break;
    await sleep(2000);
  }
  rec('detect job stored stack (express)', det?.status === 200, det?.text.slice(0, 400));
  const pr = await A.c.req('GET', `/v1/projects/${pid}`);
  rec('GET project detail', pr.status === 200, pr.text.slice(0, 200));

  // plan + audit
  const plan = await A.c.req('POST', '/v1/audits/plan', { json: { projectId: pid, profile: 'standard' } });
  rec('plan standard', plan.status < 300, `${plan.status} ${plan.text.slice(0, 300)}`);
  const created = await A.c.req('POST', '/v1/audits', { json: { projectId: pid, profile: 'standard' } });
  rec('create audit', created.status < 300 && created.data?.id, `${created.status} ${created.text.slice(0, 300)}`);
  const aid = created.data?.id;
  const created2 = await A.c.req('POST', '/v1/audits', { json: { projectId: pid2, profile: 'standard' } });
  const aid2 = created2.data?.id;

  // SSE
  let sseEvents = 0;
  const sseCtl = new AbortController();
  const ssePromise = (async () => {
    try {
      const res = await fetch(`${API}/v1/audits/${aid}/events`, { headers: { cookie: A.c.cookie(), accept: 'text/event-stream' }, signal: sseCtl.signal });
      rec('SSE connect', res.status === 200, `${res.status} ${res.headers.get('content-type')}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const t = dec.decode(value);
        sseEvents += (t.match(/^data:/gm) ?? []).length;
        if (/completed|failed|cancelled/.test(t) && /audit/.test(t)) {
          /* keep going until poll sees terminal */
        }
      }
    } catch {
      /* aborted */
    }
  })();

  const TERM = new Set(['completed', 'completed_partial', 'failed', 'cancelled']);
  const waitAudit = async (id, ms = 1500000) => {
    const end = Date.now() + ms;
    let last = '';
    let a;
    while (Date.now() < end) {
      a = (await A.c.req('GET', `/v1/audits/${id}`)).data;
      const note = `${a?.status} ${JSON.stringify(a?.progress)}`;
      if (note !== last) {
        console.log(`  audit ${id.slice(0, 8)}: ${note}`);
        last = note;
      }
      if (a && TERM.has(a.status)) return a;
      await sleep(3000);
    }
    return a;
  };
  const au = await waitAudit(aid);
  rec('express audit finished', au && (au.status === 'completed' || au.status === 'completed_partial'), `${au?.status}`);
  console.log('  modules:', JSON.stringify((au?.modules ?? []).map((m) => [m.moduleId ?? m.id, m.status, m.reason ?? m.errorCode ?? ''])));
  const au2 = aid2 ? await waitAudit(aid2) : null;
  rec('flask audit finished', au2 && (au2.status === 'completed' || au2.status === 'completed_partial'), `${au2?.status}`);
  console.log('  modules2:', JSON.stringify((au2?.modules ?? []).map((m) => [m.moduleId ?? m.id, m.status, m.reason ?? m.errorCode ?? ''])));
  sseCtl.abort();
  await ssePromise;
  rec('SSE delivered events', sseEvents > 0, `${sseEvents} data events`);

  // module pages
  const get = async (path, label = path) => {
    const r = await A.c.req('GET', path);
    rec(`GET ${label}`, r.status === 200, r.status === 200 ? '' : `${r.status} ${r.text.slice(0, 200)}`);
    return r;
  };
  const sec = await get(`/v1/security/secrets?projectId=${pid}`);
  const sFind = (sec.data?.projects ?? []).flatMap((p) => p.findings ?? []);
  rec('secrets: >=3 findings on express', sFind.length >= 3, `${sFind.length}`);
  const dep = await get(`/v1/security/dependencies?projectId=${pid}`);
  console.log('  deps summary:', JSON.stringify(dep.data?.summary ?? dep.data).slice(0, 300));
  const app = await get(`/v1/security/appsec?projectId=${pid}`);
  console.log('  appsec summary:', JSON.stringify(app.data?.summary ?? app.data).slice(0, 300));
  const inf = await get(`/v1/security/infrastructure?projectId=${pid}`);
  console.log('  infra summary:', JSON.stringify(inf.data?.summary ?? inf.data).slice(0, 300));
  await get(`/v1/audits/${aid}/dependencies`);
  const sbom = await A.c.req('GET', `/v1/audits/${aid}/sbom`);
  let sbomOk = false;
  try {
    const j = JSON.parse(sbom.text);
    sbomOk = j.bomFormat === 'CycloneDX';
  } catch {
    /* */
  }
  rec('SBOM download is CycloneDX', sbom.status === 200 && sbomOk, `${sbom.status} ${sbom.text.slice(0, 120)}`);
  bodies.push(`SBOM ${sbom.text}`);
  await get(`/v1/audits/${aid}/scores`);
  await get(`/v1/audits/${aid}/coverage`);
  await get('/v1/overview');
  await get(`/v1/projects/${pid}/overview`);
  const fl = await get(`/v1/audits/${aid}/findings`);
  const fl2 = await get('/v1/findings');
  const list = fl2.data?.items ?? fl2.data?.findings ?? (Array.isArray(fl2.data) ? fl2.data : []);
  rec('findings list non-empty', list.length > 0, `${list.length}`);
  const cats = list.map((f) => f.ruleId ?? f.title ?? f.category).slice(0, 40);
  console.log('  finding labels sample:', JSON.stringify(cats).slice(0, 700));
  const same = await A.c.req('GET', `/v1/audit-compare?base=${aid}&head=${aid}`); // the API requires two different audits
  rec('audit-compare with identical base/head is rejected 400 (base and head must differ)', same.status === 400, same.status);
  if (list[0]) {
    const fid = list[0].id;
    await get(`/v1/findings/${fid}`);
    const noJust = await A.c.req('POST', `/v1/findings/${fid}/actions/accept_risk`, { json: {} });
    rec('lifecycle action without justification rejected', noJust.status === 400 || noJust.status === 422, `${noJust.status} ${noJust.text.slice(0, 200)}`);
    const act = await A.c.req('POST', `/v1/findings/${fid}/actions/accept_risk`, { json: { justification: 'Fixture finding accepted for the smoke test.' } });
    rec('lifecycle action with justification', act.status < 300, `${act.status} ${act.text.slice(0, 250)}`);
    const foreignF = await B.c.req('GET', `/v1/findings/${fid}`);
    rec('foreign finding -> 404', foreignF.status === 404, foreignF.status);
  }
  const ex = await A.c.req('GET', '/v1/findings/export.csv');
  rec('findings export.csv', ex.status === 200, ex.status);
  bodies.push(`CSV ${ex.text}`);

  // foreign audit
  const fa = await B.c.req('GET', `/v1/audits/${aid}`);
  rec('foreign audit -> 404', fa.status === 404, fa.status);
  const fsc = await B.c.req('GET', `/v1/audits/${aid}/findings`);
  rec('foreign audit findings -> 404', fsc.status === 404, fsc.status);
  const fsb = await B.c.req('GET', `/v1/audits/${aid}/sbom`);
  rec('foreign audit sbom -> 404', fsb.status === 404, fsb.status);

  // reports
  for (const format of ['html', 'json', 'csv']) {
    const rp = await A.c.req('POST', '/v1/reports', { json: { auditId: aid, format } });
    if (!rec(`create ${format} report`, rp.status < 300 && rp.data?.id, `${rp.status} ${rp.text.slice(0, 200)}`)) continue;
    let st = rp.data;
    for (let i = 0; i < 30 && st.status && !['ready', 'completed', 'done'].includes(st.status) && st.status !== 'failed'; i++) {
      await sleep(1000);
      st = (await A.c.req('GET', '/v1/reports')).data?.items?.find?.((x) => x.id === rp.data.id) ?? st;
    }
    const link = await A.c.req('GET', `/v1/reports/${rp.data.id}/link`);
    rec(`${format} report link`, link.status === 200 && link.data?.url, `${link.status} ${link.text.slice(0, 160)}`);
    if (link.data?.url) {
      const dl = await A.c.req('GET', link.data.url);
      rec(`${format} report download`, dl.status === 200, `${dl.status} len ${dl.text.length}`);
      bodies.push(`REPORT-${format} ${dl.text}`);
      if (format === 'html') rec('html report no <script>', !/<script/i.test(dl.text));
      const dl2 = await new Client().req('GET', link.data.url, { noCookie: true });
      console.log(`  ${format} download without cookie (token only): ${dl2.status}`);
      const tampered = await A.c.req('GET', link.data.url.replace(/token=(.)/, 'token=x'));
      rec(`${format} tampered link rejected`, tampered.status >= 400, tampered.status);
      const fo = await B.c.req('GET', link.data.url);
      console.log(`  ${format} download by foreign user with link: ${fo.status}`);
    }
  }
  const rlist = await get('/v1/reports');

  // audit log
  const alog = await get('/v1/audit-log');
  rec('audit log has entries', (alog.data?.items ?? alog.data?.entries ?? []).length > 0, alog.text.slice(0, 200));
  await get('/v1/audit-log/export.csv');
  await get('/v1/org');
  await get('/v1/org/policy');

  // internal endpoints without token
  for (const [m, p] of [
    ['GET', '/v1/internal/audits/00000000-0000-0000-0000-000000000000/run-spec'],
    ['POST', '/v1/internal/audits/00000000-0000-0000-0000-000000000000/finish'],
    ['POST', '/v1/internal/audits/00000000-0000-0000-0000-000000000000/findings'],
    ['POST', '/v1/internal/ingest/result'],
    ['POST', '/v1/internal/detect/result'],
    ['GET', '/v1/internal/deletions/00000000-0000-0000-0000-000000000000/spec'],
    ['POST', '/v1/internal/deletions/00000000-0000-0000-0000-000000000000/result'],
  ]) {
    const r = await anon.req(m, p, { json: m === 'POST' ? {} : undefined, csrf: 'x', headers: { cookie: '' } });
    rec(`internal ${m} ${p.split('/').slice(3, 5).join('/')} no token -> 401/403`, r.status === 401 || r.status === 403, r.status);
    const r2 = await A.c.req(m, p, { json: m === 'POST' ? {} : undefined });
    rec(`internal ${m} ${p.split('/').slice(3, 5).join('/')} user session -> 401/403`, r2.status === 401 || r2.status === 403, r2.status);
  }

  // delete source
  const wrong = await A.c.req('POST', `/v1/projects/${pid}/delete-source`, { json: { confirmName: 'nope' } });
  rec('delete-source wrong name rejected', wrong.status === 400 || wrong.status === 422, `${wrong.status} ${wrong.text.slice(0, 200)}`);
  const del = await A.c.req('POST', `/v1/projects/${pid}/delete-source`, { json: { confirmName: projName } });
  rec('delete-source with typed name', del.status < 300, `${del.status} ${del.text.slice(0, 250)}`);
  await sleep(8000);
  const afterDel = await A.c.req('GET', `/v1/projects/${pid}`);
  console.log('  project after delete-source:', afterDel.text.slice(0, 400));
  const al2 = await A.c.req('GET', '/v1/audit-log');
  console.log('  audit-log tail:', JSON.stringify((al2.data?.items ?? al2.data?.entries ?? []).slice(0, 5).map((e) => e.action ?? e.type)));

  // secret leak grep
  const hits = [];
  for (const b of bodies) for (const s of FAKE_SECRETS) if (b.includes(s)) hits.push(`${s.slice(0, 8)}... in ${b.slice(0, 60)}`);
  rec(`ZERO fake-secret strings in ${bodies.length} responses`, hits.length === 0, hits.slice(0, 5).join(' | '));
} catch (e) {
  rec('script aborted', false, e?.stack ?? e);
} finally {
  rmSync(tmp, { recursive: true, force: true });
  const fails = results.filter((r) => !r.ok);
  console.log(`\nTOTAL ${results.length} checks, ${results.length - fails.length} pass, ${fails.length} fail`);
  for (const f of fails) console.log('  FAILED:', f.name);
  process.exit(fails.length ? 1 : 0);
}
