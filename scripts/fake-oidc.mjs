#!/usr/bin/env node
// FAKE OpenID Connect provider for scripts/e2e-smoke-phase37.mjs. Node, no dependencies, HTTP on 127.0.0.1.
// The API under test reaches it as https://idp.e2e.test/... (scripts/e2e-api-phase37.cjs redirects that host here; the
// production SSO http client refuses loopback on purpose). Issuer is always https://idp.e2e.test.
// Endpoints: /.well-known/openid-configuration, /jwks, /authorize (302 back to redirect_uri with code+state, no UI),
// /token (checks code, PKCE S256, client authentication, redirect_uri; returns an RS256 id_token).
// Admin (test only): POST /__admin/identity {email, sub, emailVerified?, amr?, nonceMode?: 'ok'|'wrong', aud?: string, iss?: string}
//   sets who the next authorize call logs in and how the id_token is cooked (to prove the API rejects it).
//   GET /__admin/log  every authorize/token call (no secrets: client secret is reported as ok/bad only).
// Usage: node scripts/fake-oidc.mjs [port]
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const PORT = Number(process.argv[2] ?? 4530);
const ISSUER = 'https://idp.e2e.test';
export const CLIENT_ID = 'e2e-client-id';
export const CLIENT_SECRET = 'e2e-client-secret-not-real';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'e2e-key-1', use: 'sig', alg: 'RS256' };
const codes = new Map(); // code -> { challenge, nonce, redirectUri, identity, used }
const log = [];
let identity = { email: 'nobody@example.invalid', sub: 'sub-none', emailVerified: true, amr: ['pwd'], nonceMode: 'ok' };

const b64u = (b) => Buffer.from(b).toString('base64url');
function idToken(claims) {
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'e2e-key-1' }));
  const body = b64u(JSON.stringify(claims));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey);
  return `${head}.${body}.${b64u(sig)}`;
}
const json = (res, status, obj, extra = {}) => {
  const t = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(t), ...extra });
  res.end(t);
};

createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (p === '/.well-known/openid-configuration') {
      return json(res, 200, {
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_basic'],
      });
    }
    if (p === '/jwks') return json(res, 200, { keys: [jwk] });
    if (p === '/__admin/identity' && req.method === 'POST') {
      identity = { emailVerified: true, amr: ['pwd'], nonceMode: 'ok', ...JSON.parse(raw || '{}') };
      return json(res, 200, { ok: true });
    }
    if (p === '/__admin/log') return json(res, 200, { log });
    if (p === '/authorize') {
      const q = url.searchParams;
      const ok = q.get('response_type') === 'code' && q.get('client_id') === CLIENT_ID && q.get('code_challenge_method') === 'S256' && !!q.get('code_challenge') && !!q.get('state') && !!q.get('nonce') && !!q.get('redirect_uri');
      log.push({ at: 'authorize', ok, hasState: !!q.get('state'), hasNonce: !!q.get('nonce'), pkce: q.get('code_challenge_method') });
      if (!ok) return json(res, 400, { error: 'invalid_request' });
      const code = randomBytes(16).toString('hex');
      codes.set(code, { challenge: q.get('code_challenge'), nonce: q.get('nonce'), redirectUri: q.get('redirect_uri'), identity: { ...identity }, used: false });
      const back = new URL(q.get('redirect_uri'));
      back.searchParams.set('code', code);
      back.searchParams.set('state', q.get('state'));
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (p === '/token' && req.method === 'POST') {
      const form = new URLSearchParams(raw);
      const basic = /^Basic (.+)$/.exec(String(req.headers.authorization ?? ''));
      const [cid, csec] = basic ? Buffer.from(basic[1], 'base64').toString().split(':') : [form.get('client_id'), form.get('client_secret')];
      const entry = codes.get(form.get('code') ?? '');
      const authOk = decodeURIComponent(cid ?? '') === CLIENT_ID && decodeURIComponent(csec ?? '') === CLIENT_SECRET;
      const pkceOk = !!entry && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === entry.challenge;
      const redirOk = !!entry && form.get('redirect_uri') === entry.redirectUri;
      const fresh = !!entry && !entry.used;
      log.push({ at: 'token', authOk, pkceOk, redirOk, fresh });
      if (!entry || !authOk || !pkceOk || !redirOk || !fresh) return json(res, 400, { error: 'invalid_grant' });
      entry.used = true;
      const id = entry.identity;
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        iss: id.iss ?? ISSUER,
        aud: id.aud ?? CLIENT_ID,
        sub: id.sub,
        email: id.email,
        email_verified: id.emailVerified,
        nonce: id.nonceMode === 'wrong' ? 'not-the-nonce' : entry.nonce,
        iat: now,
        exp: now + 300,
        amr: id.amr,
      };
      return json(res, 200, { access_token: 'fake-access', token_type: 'Bearer', expires_in: 300, id_token: idToken(claims) });
    }
    return json(res, 404, { error: 'not_found' });
  });
}).listen(PORT, '127.0.0.1', () => console.log(`fake oidc listening on 127.0.0.1:${PORT}`));
