#!/usr/bin/env node
// Dogfood audit: audits THIS repository through the public API, end to end (docs/14 Sprint 12).
// Node 20+, no dependencies (global fetch/FormData/Blob). Never run by the build step.
//
// Flow: signup a throwaway user -> create project -> upload `git archive` ZIP of HEAD -> wait for the
// upload to be accepted -> plan + create a 'standard' audit -> poll it to a terminal state -> assert ->
// create JSON and HTML reports and check the required sections.
//
// Output policy: prints COUNTS and status words only. Never finding titles, paths, rule ids, evidence
// or API response bodies (any of them could carry scanned text).
//
// Env (all optional):
//   API_URL                        default http://localhost:4000   (public API origin, no trailing slash)
//   DOGFOOD_AUDIT_TIMEOUT_SECONDS  default 1800  (whole audit)
//   DOGFOOD_UPLOAD_TIMEOUT_SECONDS default 300   (ingest: ClamAV + validator sandbox)
//   DOGFOOD_REPORT_DIR             if set, the HTML report is written there as dogfood-report.html
//   DOGFOOD_PROFILE                default 'standard'
//
// Exit code 0 = all assertions passed, 1 = an assertion failed, 2 = unexpected error.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
const PROFILE = process.env.DOGFOOD_PROFILE ?? 'standard';
const AUDIT_TIMEOUT_MS = Number(process.env.DOGFOOD_AUDIT_TIMEOUT_SECONDS ?? 1800) * 1000;
const UPLOAD_TIMEOUT_MS = Number(process.env.DOGFOOD_UPLOAD_TIMEOUT_SECONDS ?? 300) * 1000;
const POLL_MS = 3000;
const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

// Same rule as isMaskedSnippet in packages/shared/src/mask.ts: <=4 safe chars + exactly 12 asterisks.
const MASK_RE = /^[A-Za-z0-9_-]{0,4}[*]{12}$/;
const TERMINAL_AUDIT = new Set(['completed', 'completed_partial', 'failed', 'cancelled']);

const failures = [];
const log = (msg) => console.log(`[dogfood] ${msg}`);
function check(ok, label) {
  console.log(`[dogfood] ${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
  return ok;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- tiny HTTP client with a cookie jar and CSRF double-submit ----
const jar = new Map();
function storeCookies(res) {
  for (const line of res.headers.getSetCookie?.() ?? []) {
    const [pair] = line.split(';');
    const i = pair.indexOf('=');
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
}
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');

/** Errors carry method, path and status only, never the response body. */
class ApiError extends Error {}

async function api(method, path, { json, form, raw } = {}) {
  const headers = { cookie: cookieHeader() };
  if (method !== 'GET') headers['x-csrf-token'] = jar.get('audit_csrf') ?? '';
  let body;
  if (json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form; // fetch sets the multipart boundary itself
  }
  const res = await fetch(`${API}${path}`, { method, headers, body, redirect: 'manual' });
  storeCookies(res);
  if (!res.ok) throw new ApiError(`${method} ${path.split('?')[0]} -> HTTP ${res.status}`);
  if (raw) return res;
  return res.status === 204 ? null : res.json();
}

async function pollUntil(label, timeoutMs, fn) {
  const end = Date.now() + timeoutMs;
  let last = '';
  for (;;) {
    const r = await fn();
    if (r.done) return r.value;
    if (r.note !== last) {
      log(r.note);
      last = r.note;
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await sleep(POLL_MS);
  }
}

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'dogfood-'));
  try {
    // 1. Throwaway user. Fake, run-unique credentials; the password is never printed.
    const suffix = randomBytes(5).toString('hex');
    const email = `dogfood-${suffix}@example.invalid`;
    const password = `Df-${randomBytes(12).toString('hex')}`;
    await api('GET', '/v1/auth/csrf');
    await api('POST', '/v1/auth/signup', { json: { email, password, orgName: `Dogfood ${suffix}` } });
    // Cookies rotate on signup: refresh the CSRF token for the new session.
    await api('GET', '/v1/auth/csrf');
    log('signed up a throwaway user');

    // 2. Project
    const project = await api('POST', '/v1/projects', { json: { name: `dogfood-${suffix}` } });

    // 3. ZIP of the committed tree (untracked and ignored files are excluded by design).
    const zipPath = join(tmp, 'repo.zip');
    execFileSync('git', ['archive', '--format=zip', '-o', zipPath, 'HEAD'], { cwd: REPO_ROOT, stdio: 'inherit' });
    const zipBytes = readFileSync(zipPath);
    log(`archive size ${(statSync(zipPath).size / 1048576).toFixed(1)} MiB`);

    const form = new FormData();
    form.append('file', new Blob([zipBytes], { type: 'application/zip' }), 'repo.zip');
    const upload = await api('POST', `/v1/projects/${project.id}/uploads`, { form });

    // 4. Wait for acceptance (virus scan + validator sandbox run in the ingest worker).
    const finalUpload = await pollUntil('upload acceptance', UPLOAD_TIMEOUT_MS, async () => {
      const u = await api('GET', `/v1/uploads/${upload.id}`);
      const terminal = u.status === 'accepted' || u.status === 'rejected' || u.status === 'error';
      return { done: terminal, value: u, note: `upload status: ${u.status}` };
    });
    // Only the machine-readable rejection code is shown, never the free-text detail.
    if (!check(finalUpload.status === 'accepted', `upload accepted (status ${finalUpload.status}${finalUpload.rejectionCode ? `, code ${finalUpload.rejectionCode}` : ''})`)) {
      return;
    }

    // 5. Plan then create. The server recomputes the plan from the same request.
    const request = { projectId: project.id, profile: PROFILE };
    const plan = await api('POST', '/v1/audits/plan', { json: request });
    log(`plan has ${Array.isArray(plan.modules) ? plan.modules.length : '?'} module entries`);
    const created = await api('POST', '/v1/audits', { json: request });

    // 6. Follow progress.
    const audit = await pollUntil('audit to finish', AUDIT_TIMEOUT_MS, async () => {
      const a = await api('GET', `/v1/audits/${created.id}`);
      return { done: TERMINAL_AUDIT.has(a.status), value: a, note: `audit ${a.status}: ${a.progress?.done}/${a.progress?.total} modules done` };
    });

    check(audit.status === 'completed' || audit.status === 'completed_partial', `audit finished as completed or completed_partial (got ${audit.status})`);
    const byStatus = {};
    for (const m of audit.modules) byStatus[m.status] = (byStatus[m.status] ?? 0) + 1;
    log(`module statuses: ${JSON.stringify(byStatus)}`);
    check(!audit.modules.some((m) => m.status === 'error'), 'no module in error');

    // 7. Secrets findings must carry only the fixed mask.
    const secrets = await api('GET', `/v1/security/secrets?projectId=${project.id}`);
    const sFindings = (secrets.projects ?? []).flatMap((p) => p.findings ?? []);
    const unmasked = sFindings.filter((f) => f.evidenceMasked != null && !MASK_RE.test(f.evidenceMasked));
    log(`secrets findings: ${sFindings.length}`);
    check(unmasked.length === 0, `every secrets evidenceMasked matches the mask regex (${unmasked.length} violations)`);

    // 8. Reports. JSON first, then HTML (kept as a CI artifact when DOGFOOD_REPORT_DIR is set).
    const jsonText = await createAndDownload(audit.id, 'json');
    let manifestOk = false;
    try {
      const m = JSON.parse(jsonText);
      manifestOk = Array.isArray(m.modulesNotAssessed) && Array.isArray(m.limitations) && m.limitations.length > 0;
    } catch {
      /* stays false */
    }
    check(manifestOk, 'JSON report parses and has modulesNotAssessed and non-empty limitations');

    const html = await createAndDownload(audit.id, 'html');
    check(html.includes('Modules not assessed'), "HTML report contains 'Modules not assessed'");
    check(html.includes('Limitations and assumptions'), "HTML report contains 'Limitations and assumptions'");
    check(!/<script/i.test(html), 'HTML report contains no script tag');
    const reportDir = process.env.DOGFOOD_REPORT_DIR;
    if (reportDir) {
      mkdirSync(reportDir, { recursive: true });
      writeFileSync(join(reportDir, 'dogfood-report.html'), html);
      log('HTML report saved');
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Creates a report, fetches a short-lived link, downloads the file (session cookie + token). */
async function createAndDownload(auditId, format) {
  const report = await api('POST', '/v1/reports', { json: { auditId, format } });
  const link = await api('GET', `/v1/reports/${report.id}/link`);
  // The link is relative to the API origin (e.g. /v1/reports/<id>/download?token=...).
  const res = await api('GET', link.url, { raw: true });
  return res.text();
}

main()
  .then(() => {
    if (failures.length > 0) {
      console.error(`[dogfood] ${failures.length} assertion(s) failed`);
      process.exit(1);
    }
    log('all assertions passed');
  })
  .catch((err) => {
    // Message only (ApiError text is method, path and status), no stack, no bodies.
    console.error(`[dogfood] error: ${err instanceof Error ? err.message : 'unknown error'}`);
    process.exit(failures.length > 0 ? 1 : 2);
  });
