#!/usr/bin/env node
// A tiny FAKE GitHub REST API for the Phase 2 end-to-end smoke test (scripts/e2e-smoke-phase2.mjs).
// Node 24, no dependencies. Listens on 127.0.0.1 only. It implements just the calls the API makes
// (GitHub App flow): installation lookup (App JWT, RS256 verified against the public key), access tokens,
// repositories, branches, commits, git refs. Everything is invented test data.
//
// Usage: node scripts/fake-github.mjs <port> <path-to-app-public-key.pem>
// Admin endpoints (test only, under /__admin): GET tokens, GET calls, POST set-head {repo, branch, sha}.
import { createHash, createPublicKey, verify as cryptoVerify, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

export const FAKE_APP_ID = '424242';
const sha = (s) => createHash('sha1').update(s).digest('hex');

export const INSTALLATIONS = {
  1001: { id: 1001, account: { login: 'fake-org', type: 'Organization' }, repository_selection: 'selected' },
  1002: { id: 1002, account: { login: 'fake-user', type: 'User' }, repository_selection: 'all' },
};
// ---- OAuth-on-install (installation ownership proof). Client credentials the API under test must be given as
// GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET (GITHUB_OAUTH_BASE -> this server). GitHub users and the installations each
// can access; 'fake-stranger' can access none. Codes are minted through /__admin/mint-code and are SINGLE USE.
export const FAKE_CLIENT_ID = 'Iv1.fakeclientid0001';
export const FAKE_CLIENT_SECRET = 'fake-client-secret-0123456789abcdef0123456789';
export const FAKE_USERS = {
  'fake-org-admin': { id: 9001, login: 'fake-org-admin', installations: [1001] },
  'fake-user-owner': { id: 9002, login: 'fake-user-owner', installations: [1002] },
  'fake-stranger': { id: 9003, login: 'fake-stranger', installations: [] },
  // sees an installation that GitHub's App endpoint does not know (exercises not_found after a passed proof)
  'fake-ghost': { id: 9004, login: 'fake-ghost', installations: [999999] },
};
const oauthCodes = new Map(); // code -> login (deleted when exchanged)
const userTokens = new Map(); // gho_ token -> login
const PERMS = { contents: 'read', metadata: 'read', pull_requests: 'read' };
// Phase 7 write API (branch + pull request delivery). The App is "write capable" per installation only after
// POST /__admin/set-write {installation, on:true}; until then a write-token request is refused (as GitHub would).
const WRITE_ON = new Set();
const WRITE_PERMS = { contents: 'write', metadata: 'read', pull_requests: 'write' };
const writeTokens = new Map(); // token -> repository id
const objects = new Map(); // "repo|sha" -> kind
const refs = new Map(); // "repo|branch" -> sha (branches created through the API)
const prs = [];
const writeLog = []; // every write attempt, with the verdict

const REPOS = {
  1001: [
    { id: 7001, full_name: 'fake-org/shop', default_branch: 'main', private: true },
    { id: 7002, full_name: 'fake-org/notes', default_branch: 'develop', private: false },
  ],
  1002: [{ id: 7003, full_name: 'fake-user/solo', default_branch: 'main', private: false }],
};
// head sha per "repo|branch"; mutable through the admin endpoint
const heads = new Map([
  ['fake-org/shop|main', sha('shop-main-1')],
  ['fake-org/shop|feature/login', sha('shop-feature-1')],
  ['fake-org/notes|develop', sha('notes-develop-1')],
  ['fake-user/solo|main', sha('solo-main-1')],
]);
const commitsOf = (repo, branch) => {
  const head = heads.get(`${repo}|${branch}`);
  if (!head) return null;
  return [head, sha(`${repo}-${branch}-older-1`), sha(`${repo}-${branch}-older-2`)].map((s, i) => ({
    sha: s,
    commit: { message: `Fake commit ${i} on ${branch}\n\nbody line`, author: { date: '2026-11-0' + (3 - i) + 'T10:00:00Z' } },
  }));
};

const issuedTokens = []; // for the test to grep API logs
const calls = [];

let publicKey = null;
function jwtOk(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    const now = Math.floor(Date.now() / 1000);
    if (String(claims.iss) !== FAKE_APP_ID || claims.exp < now || claims.exp - now > 600) return false;
    return cryptoVerify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, Buffer.from(parts[2], 'base64url'));
  } catch {
    return false;
  }
}

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

export function startFakeGithub(port, publicKeyPem) {
  publicKey = createPublicKey(publicKeyPem);
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const path = url.pathname;
      const auth = String(req.headers.authorization ?? '');
      const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (path.startsWith('/__admin/')) {
        if (path === '/__admin/tokens') return json(res, 200, { tokens: issuedTokens });
        if (path === '/__admin/calls') return json(res, 200, { calls });
        if (path === '/__admin/set-head' && req.method === 'POST') {
          const b = JSON.parse(body || '{}');
          heads.set(`${b.repo}|${b.branch}`, b.sha);
          return json(res, 200, { ok: true });
        }
        if (path === '/__admin/set-write' && req.method === 'POST') {
          const b = JSON.parse(body || '{}');
          if (b.on) WRITE_ON.add(Number(b.installation));
          else WRITE_ON.delete(Number(b.installation));
          return json(res, 200, { ok: true, on: WRITE_ON.has(Number(b.installation)) });
        }
        if (path === '/__admin/write-state') return json(res, 200, { refs: Object.fromEntries(refs), prs, writeLog, heads: Object.fromEntries(heads) });
        if (path === '/__admin/mint-code' && req.method === 'POST') {
          const b = JSON.parse(body || '{}');
          if (!FAKE_USERS[b.login]) return json(res, 404, { message: 'unknown fake user' });
          const code = `fakecode-${randomBytes(10).toString('hex')}`;
          oauthCodes.set(code, b.login);
          return json(res, 200, { code });
        }
        return json(res, 404, {});
      }
      calls.push(`${req.method} ${path.replace(/\/access_tokens$/, '/access_tokens')} auth=${bearer.startsWith('ghs_') ? 'installation' : bearer ? 'app-jwt' : 'none'}`);
      let m;
      // App-level calls (JWT)
      if ((m = /^\/app\/installations\/(\d+)$/.exec(path)) && req.method === 'GET') {
        if (!jwtOk(bearer)) return json(res, 401, { message: 'bad jwt' });
        const inst = INSTALLATIONS[m[1]];
        if (!inst) return json(res, 404, { message: 'Not Found' });
        return json(res, 200, { ...inst, permissions: WRITE_ON.has(Number(m[1])) ? WRITE_PERMS : PERMS, suspended_at: null });
      }
      if ((m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path)) && req.method === 'POST') {
        if (!jwtOk(bearer)) return json(res, 401, { message: 'bad jwt' });
        if (!INSTALLATIONS[m[1]]) return json(res, 404, { message: 'Not Found' });
        const b = body ? JSON.parse(body) : {};
        // least privilege: a missing permissions map would grant all; a write request needs the install to allow write,
        // exactly {contents:write, pull_requests:write, metadata:read}, and exactly one repository id.
        if (!b.permissions) return json(res, 422, { message: 'permissions required' });
        const wantsWrite = Object.values(b.permissions).some((v) => v !== 'read');
        if (wantsWrite) {
          const exact = JSON.stringify(Object.entries(b.permissions).sort()) === JSON.stringify(Object.entries(WRITE_PERMS).sort());
          const one = Array.isArray(b.repository_ids) && b.repository_ids.length === 1;
          if (!WRITE_ON.has(Number(m[1])) || !exact || !one) {
            writeLog.push({ what: 'mint-write-token', ok: false, exact, one, installed: WRITE_ON.has(Number(m[1])) });
            return json(res, 422, { message: 'write permission not granted' });
          }
        }
        const token = `ghs_FAKEINSTALLTOKEN_${m[1]}_${randomBytes(12).toString("hex")}`;
        if (wantsWrite) writeTokens.set(token, b.repository_ids[0]);
        issuedTokens.push(token);
        return json(res, 201, { token, expires_at: new Date(Date.now() + 3600_000).toISOString() });
      }
      // ---- OAuth exchange and user-token calls (ownership proof)
      if (path === '/login/oauth/access_token' && req.method === 'POST') {
        let b = {};
        try { b = JSON.parse(body || '{}'); } catch { /* leave empty */ }
        const login = oauthCodes.get(String(b.code ?? ''));
        // GitHub answers 200 with an `error` field for a bad client, bad or already used code.
        if (b.client_id !== FAKE_CLIENT_ID || b.client_secret !== FAKE_CLIENT_SECRET || !login) {
          return json(res, 200, { error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' });
        }
        oauthCodes.delete(b.code); // single use
        const token = `gho_FAKEUSERTOKEN_${randomBytes(12).toString('hex')}`;
        userTokens.set(token, login);
        return json(res, 200, { access_token: token, token_type: 'bearer', scope: '' });
      }
      if (path === '/user' && req.method === 'GET') {
        const login = userTokens.get(bearer);
        if (!login) return json(res, 401, { message: 'Bad credentials' });
        return json(res, 200, { id: FAKE_USERS[login].id, login });
      }
      if (path === '/user/installations' && req.method === 'GET') {
        const login = userTokens.get(bearer);
        if (!login) return json(res, 401, { message: 'Bad credentials' });
        const all = FAKE_USERS[login].installations;
        const per = Number(url.searchParams.get('per_page') ?? '30');
        const page = Number(url.searchParams.get('page') ?? '1');
        return json(res, 200, { total_count: all.length, installations: all.slice((page - 1) * per, page * per).map((id) => ({ id })) });
      }
      // installation-level calls
      const tm = /^ghs_FAKEINSTALLTOKEN_(\d+)_/.exec(bearer);
      if (!tm || !issuedTokens.includes(bearer)) return json(res, 401, { message: 'bad credentials' });
      const instId = tm[1];
      if (path === '/installation/repositories') {
        const page = Number(url.searchParams.get('page') ?? '1');
        return json(res, 200, { repositories: page === 1 ? REPOS[instId] ?? [] : [] });
      }
      const allowed = (full) => (REPOS[instId] ?? []).some((r) => r.full_name === full);
      if ((m = /^\/repos\/([^/]+\/[^/]+)\/branches$/.exec(path))) {
        if (!allowed(m[1])) return json(res, 404, { message: 'Not Found' });
        const out = [...heads].filter(([k]) => k.startsWith(m[1] + '|')).map(([k, v]) => ({ name: k.split('|')[1], commit: { sha: v } }));
        return json(res, 200, out);
      }
      if ((m = /^\/repos\/([^/]+\/[^/]+)\/commits$/.exec(path))) {
        if (!allowed(m[1])) return json(res, 404, { message: 'Not Found' });
        const c = commitsOf(m[1], url.searchParams.get('sha') ?? '');
        return c ? json(res, 200, c) : json(res, 404, { message: 'No commit found for SHA' });
      }
      if ((m = /^\/repos\/([^/]+\/[^/]+)\/git\/ref\/heads\/(.+)$/.exec(path))) {
        if (!allowed(m[1])) return json(res, 404, { message: 'Not Found' });
        const head = heads.get(`${m[1]}|${decodeURIComponent(m[2]).split('/').map((s) => s).join('/')}`);
        return head ? json(res, 200, { ref: `refs/heads/${m[2]}`, object: { sha: head, type: 'commit' } }) : json(res, 404, { message: 'Not Found' });
      }
      if ((m = /^\/repos\/([^/]+\/[^/]+)\/commits\/([0-9a-f]{40})$/.exec(path))) {
        if (!allowed(m[1])) return json(res, 404, { message: 'Not Found' });
        const known = [...heads].some(([k, v]) => k.startsWith(m[1] + '|') && v === m[2]) || [...heads.keys()].some((k) => k.startsWith(m[1] + '|') && [1, 2].some((i) => sha(`${m[1]}-${k.split('|')[1]}-older-${i}`) === m[2]));
        return known ? json(res, 200, { sha: m[2] }) : json(res, 404, { message: 'No commit found for SHA' });
      }
      // ---- write API (only a write token minted for exactly this repository may use it)
      if ((m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(path)) && allowed(m[1])) {
        const repo = m[1];
        const sub = m[2] ?? '';
        const repoId = (REPOS[instId] ?? []).find((r) => r.full_name === repo)?.id;
        const isWriteTok = writeTokens.get(bearer) === repoId;
        const b = body ? JSON.parse(body) : {};
        const dflt = (REPOS[instId] ?? []).find((r) => r.full_name === repo)?.default_branch;
        if (req.method === 'GET' && sub === '') return json(res, 200, { id: repoId, full_name: repo, default_branch: dflt });
        const gc = /^\/git\/commits\/([0-9a-f]{40})$/.exec(sub);
        if (req.method === 'GET' && gc) {
          const known = objects.has(repo + '|' + gc[1]) || [...heads].some(([k, v]) => k.startsWith(repo + '|') && v === gc[1]);
          return known ? json(res, 200, { sha: gc[1], tree: { sha: sha('tree-of-' + gc[1]) } }) : json(res, 404, { message: 'Not Found' });
        }
        if (req.method !== 'POST') {
          writeLog.push({ what: 'forbidden-method', method: req.method, path: sub, ok: false });
          return json(res, 405, { message: 'method not allowed in this fake' });
        }
        if (!isWriteTok) {
          writeLog.push({ what: 'write-with-read-token', path: sub, ok: false });
          return json(res, 403, { message: 'Resource not accessible by integration' });
        }
        const mk = (kind) => {
          const id = sha(kind + JSON.stringify(b) + randomBytes(4).toString('hex'));
          objects.set(repo + '|' + id, kind);
          writeLog.push({ what: kind, ok: true });
          return json(res, 201, { sha: id });
        };
        if (sub === '/git/blobs') return mk('blob');
        if (sub === '/git/trees') return mk('tree');
        if (sub === '/git/commits') return mk('commit');
        if (sub === '/git/refs') {
          const mm = /^refs\/heads\/(.+)$/.exec(String(b.ref ?? ''));
          if (!mm) return json(res, 422, { message: 'bad ref' });
          const branch = mm[1];
          const exists = heads.has(repo + '|' + branch) || refs.has(repo + '|' + branch);
          if (branch === dflt || exists) {
            writeLog.push({ what: 'create-ref', branch, ok: false, reason: branch === dflt ? 'default-branch' : 'exists' });
            return json(res, 422, { message: 'Reference already exists' });
          }
          refs.set(repo + '|' + branch, b.sha);
          writeLog.push({ what: 'create-ref', branch, ok: true });
          return json(res, 201, { ref: b.ref, object: { sha: b.sha } });
        }
        if (sub === '/pulls') {
          if (!refs.has(repo + '|' + b.head) || b.base !== dflt) {
            writeLog.push({ what: 'create-pr', ok: false });
            return json(res, 422, { message: 'Validation Failed' });
          }
          const number = prs.length + 1;
          prs.push({ number, repo, head: b.head, base: b.base, title: b.title, body: b.body });
          writeLog.push({ what: 'create-pr', ok: true, head: b.head, base: b.base });
          return json(res, 201, { number, html_url: 'https://fake.invalid/pull/' + number, head: { sha: refs.get(repo + '|' + b.head) } });
        }
      }
      return json(res, 404, { message: 'Not Found' });
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const port = Number(process.argv[2] ?? 4510);
  const keyPath = process.argv[3];
  if (!keyPath) {
    console.error('usage: node scripts/fake-github.mjs <port> <public-key.pem>');
    process.exit(2);
  }
  await startFakeGithub(port, readFileSync(keyPath, 'utf8'));
  console.log(`fake github listening on 127.0.0.1:${port}`);
}
