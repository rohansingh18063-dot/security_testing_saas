import { createSign, generateKeyPairSync } from 'node:crypto';
import { MfaEnforcementService } from './mfa-enforcement.service';
import { OidcClient } from './oidc-client';
import { hashState, s256Challenge } from './pkce';
import { openLoginSecrets, sealClientSecret } from './sso-crypto';
import { SsoLoginService } from './sso-login.service';
import type { SsoHttpClient, SsoHttpRequest } from './http-client';
import { FAKE_KEY, FAKE_KEY_B64, ORG, OWNER, MEMBER, fakeDb, pgError, type Route } from '../rbac/test-support';

// End-to-end callback validation with a scripted DB, a fake IdP HTTP client and REAL crypto/JWT code.
// No network, no real IdP. Written, not run.

const ISS = 'https://idp.example.test';
const CLIENT = 'fake-client-id';
const NOW = 1_800_000_000_000;
const nowS = Math.floor(NOW / 1000);
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherRsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const JWKS = { keys: [{ ...(rsa.publicKey.export({ format: 'jwk' }) as object), kid: 'k1', use: 'sig' }] };

const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(claims: Record<string, unknown>, key = rsa.privateKey) {
  const data = `${b64u({ alg: 'RS256', kid: 'k1' })}.${b64u(claims)}`;
  return `${data}.${createSign('sha256').update(data).sign(key).toString('base64url')}`;
}

type Policy = { role: 'owner' | 'member'; sso_enforced: boolean; mfa_required: boolean; grace_ends_at: Date | null; mfa_enabled: boolean };

function build(
  opts: { policy?: Partial<Policy>; completeLogin?: Route[1]; linkVerification?: Route[1]; cfg?: Record<string, unknown>; slugFound?: boolean } = {},
) {
  const stored: Array<{ hash: Buffer; org: string; sealed: Buffer; purpose: string; initiator: string | null; returnTo: string; used: boolean }> = [];
  const pol: Policy = { role: 'member', sso_enforced: false, mfa_required: false, grace_ends_at: null, mfa_enabled: false, ...opts.policy };
  const cfgRow = {
    issuer: ISS,
    client_id: CLIENT,
    client_secret_enc: sealClientSecret(FAKE_KEY, ORG, 'fake-client-secret'),
    authorization_endpoint: `${ISS}/authorize`,
    token_endpoint: `${ISS}/token`,
    jwks_uri: `${ISS}/jwks`,
    token_auth_method: 'client_secret_basic',
    allowed_domains: ['example.com'],
    jit_enabled: true,
    accept_idp_mfa: false,
    enabled: true,
    ...opts.cfg,
  };
  const { db, calls } = fakeDb([
    [/FROM sso_org_by_slug/, () => ({ rows: opts.slugFound === false ? [] : [{ org_id: ORG }] })],
    [/FROM sso_login_config/, { rows: [cfgRow] }],
    [
      /sso_state_create/,
      (p) => {
        stored.push({ hash: p[0] as Buffer, org: p[1] as string, sealed: p[2] as Buffer, purpose: p[3] as string, initiator: p[4] as string | null, returnTo: p[5] as string, used: false });
        return { rows: [] };
      },
    ],
    [
      /FROM sso_state_consume/,
      (p) => {
        const s = stored.find((x) => x.hash.equals(p[0] as Buffer) && !x.used);
        if (!s) return { rows: [] };
        s.used = true; // single use: the SQL function's UPDATE ... WHERE consumed_at IS NULL
        return { rows: [{ org_id: s.org, secrets_enc: s.sealed, purpose: s.purpose, initiator_user_id: s.initiator, return_to: s.returnTo }] };
      },
    ],
    [/FROM sso_complete_login/, opts.completeLogin ?? { rows: [{ user_id: MEMBER, role: 'member', mfa_enabled: false, jit_created: false }] }],
    [/sso_link_for_verification/, opts.linkVerification ?? { rows: [] }],
    [/sso_audit/, { rows: [] }],
    [/FROM auth_login_policy/, () => ({ rows: [pol] })],
  ]);

  const tokenReq: SsoHttpRequest[] = [];
  let tokenResponse: { status: number; body: unknown } = { status: 200, body: {} };
  const http: SsoHttpClient = {
    request: async (r) => {
      if (r.method === 'POST') {
        tokenReq.push(r);
        return { status: tokenResponse.status, body: JSON.stringify(tokenResponse.body) };
      }
      return { status: 200, body: JSON.stringify(JWKS) };
    },
  };
  const config = {
    get: (k: string) =>
      ({ SSO_ENCRYPTION_KEY: FAKE_KEY_B64, MFA_ENCRYPTION_KEY: FAKE_KEY_B64, API_PUBLIC_URL: 'https://api.example.test', WEB_ORIGIN: 'https://app.example.test' })[k],
  };
  const auth = { openSession: jest.fn(async (u: string, o: string, r: string) => ({ userId: u, orgId: o, role: r, token: 'fake-session-token', expiresAt: new Date(NOW) })) };
  const oidc = new OidcClient(http);
  oidc.now = () => NOW;
  const enforcement = new MfaEnforcementService(db as never, config as never);
  enforcement.now = () => NOW;
  const svc = new SsoLoginService(db as never, config as never, oidc, auth as never, enforcement);
  svc.now = () => NOW;

  /** Runs leg 1 and returns what the browser would carry into leg 2. */
  async function start(returnTo?: string) {
    const { redirectUrl, binding } = await svc.start({ orgSlug: 'acme', returnTo }, { ip: '198.51.100.1' });
    const u = new URL(redirectUrl);
    return { redirectUrl, binding, state: u.searchParams.get('state')!, nonce: u.searchParams.get('nonce')!, challenge: u.searchParams.get('code_challenge')! };
  }
  const claimsFor = (nonce: string, over: Record<string, unknown> = {}) => ({
    iss: ISS, sub: 'sub-1', aud: CLIENT, exp: nowS + 300, iat: nowS, nonce, email: 'alice@example.com', email_verified: true, ...over,
  });
  const callback = (state: string, binding: string | undefined, token: string, extra: Record<string, unknown> = {}) => {
    tokenResponse = { status: 200, body: { id_token: token } };
    return svc.handleCallback({ code: 'fake-auth-code', state, ...extra }, binding, { ip: '198.51.100.1' });
  };
  return { svc, calls, stored, auth, tokenReq, setToken: (t: typeof tokenResponse) => (tokenResponse = t), start, claimsFor, callback, pol };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? 'other';
  }
  return undefined;
};

describe('SsoLoginService.start', () => {
  it('redirects to the validated authorization endpoint with S256 PKCE, state and nonce', async () => {
    const t = build();
    const s = await t.start();
    expect(s.redirectUrl.startsWith(`${ISS}/authorize?`)).toBe(true);
    expect(new URL(s.redirectUrl).searchParams.get('redirect_uri')).toBe('https://api.example.test/v1/auth/sso/callback');
    expect(s.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(s.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
  it('stores ONLY the state hash and an encrypted blob: no plaintext state, nonce or verifier in the database call', async () => {
    const t = build();
    const s = await t.start();
    const row = t.stored[0]!;
    expect(row.hash.equals(hashState(s.state))).toBe(true);
    const sec = openLoginSecrets(FAKE_KEY, row.hash, row.sealed);
    expect(s.challenge).toBe(s256Challenge(sec.codeVerifier));
    const create = t.calls.find((c) => /sso_state_create/.test(c.sql))!;
    for (const secret of [s.state, s.nonce, sec.codeVerifier, sec.binding]) {
      expect(JSON.stringify(create.params)).not.toContain(secret);
      expect(row.sealed.toString('latin1')).not.toContain(secret);
    }
    expect(create.params[6]).toBe(600); // 10 minute lifetime
  });
  it('unknown and not-enabled organisations get the same refusal', async () => {
    const t = build({ slugFound: false });
    expect(await code(t.svc.start({ orgSlug: 'nope' }, { ip: '198.51.100.1' }))).toBe('sso_not_available');
    const disabled = build({ cfg: { enabled: false } });
    expect(await code(disabled.svc.start({ orgSlug: 'acme' }, { ip: '198.51.100.1' }))).toBe('sso_not_available');
  });
  it('sanitises returnTo before storing it (open redirect)', async () => {
    const t = build();
    await t.start('https://evil.example.test/x');
    expect(t.stored[0]!.returnTo).toBe('/');
    const t2 = build();
    await t2.start('/projects/42');
    expect(t2.stored[0]!.returnTo).toBe('/projects/42');
  });
  it('rate-limits start per IP (429 after 20 in a minute)', async () => {
    const t = build();
    for (let i = 0; i < 20; i++) await t.svc.start({ orgSlug: 'acme' }, { ip: '198.51.100.7' });
    await expect(t.svc.start({ orgSlug: 'acme' }, { ip: '198.51.100.7' })).rejects.toMatchObject({ status: 429 });
  });
});

describe('SsoLoginService.handleCallback: success', () => {
  it('verifies everything, then opens a member session for the linked user', async () => {
    const t = build();
    const s = await t.start('/projects');
    const out = await t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce)));
    expect(out.kind).toBe('session');
    expect(t.auth.openSession).toHaveBeenCalledWith(MEMBER, ORG, 'member', expect.anything());
    // The token request carried the PKCE verifier and Basic client auth, never the code in a URL.
    const form = new URLSearchParams(t.tokenReq[0]!.body);
    expect(form.get('code_verifier')).toHaveLength(43);
    expect(t.tokenReq[0]!.url).toBe(`${ISS}/token`);
    expect(out.kind === 'session' && out.returnTo).toBe('/projects');
  });
  it('passes the verified identity (issuer, sub, lower-cased email) to the one SQL decision function', async () => {
    const t = build();
    const s = await t.start();
    await t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce, { email: 'Alice@Example.COM' })));
    const call = t.calls.find((c) => /FROM sso_complete_login/.test(c.sql))!;
    expect(call.params).toEqual([ORG, ISS, 'sub-1', 'alice@example.com', true]);
  });
});

describe('SsoLoginService.handleCallback: validation failures', () => {
  it('malformed state: refused before touching the database', async () => {
    const t = build();
    for (const bad of [undefined, '', 'short', 'x'.repeat(44), 'a b'.padEnd(43, 'c'), 42, { a: 1 }]) {
      expect(await code(t.svc.handleCallback({ code: 'c', state: bad }, 'b', {}))).toBe('state_invalid');
    }
    expect(t.calls.filter((c) => /sso_state_consume/.test(c.sql))).toHaveLength(0);
  });
  it('unknown state (never issued or expired) is refused', async () => {
    const t = build();
    expect(await code(t.svc.handleCallback({ code: 'c', state: 'a'.repeat(43) }, 'b', {}))).toBe('state_invalid');
  });
  it('REPLAY: the same callback twice succeeds once, then state_invalid; one session only', async () => {
    const t = build();
    const s = await t.start();
    const tok = idToken(t.claimsFor(s.nonce));
    await t.callback(s.state, s.binding, tok);
    expect(await code(t.callback(s.state, s.binding, tok))).toBe('state_invalid');
    expect(t.auth.openSession).toHaveBeenCalledTimes(1);
  });
  it('LOGIN CSRF: a missing or wrong binding cookie is refused and the code is never exchanged', async () => {
    const t = build();
    const s = await t.start();
    expect(await code(t.callback(s.state, undefined, idToken(t.claimsFor(s.nonce))))).toBe('state_invalid');
    expect(t.tokenReq).toHaveLength(0);
    const t2 = build();
    const s2 = await t2.start();
    expect(await code(t2.callback(s2.state, 'x'.repeat(43), idToken(t2.claimsFor(s2.nonce))))).toBe('state_invalid');
    expect(t2.tokenReq).toHaveLength(0);
    expect(t2.auth.openSession).not.toHaveBeenCalled();
  });
  it('a state that was spent by a failed attempt cannot be retried', async () => {
    const t = build();
    const s = await t.start();
    await code(t.callback(s.state, 'wrong'.padEnd(43, 'x'), idToken(t.claimsFor(s.nonce))));
    expect(await code(t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce))))).toBe('state_invalid');
  });
  it('IdP error parameter: idp_error, IdP text ignored', async () => {
    const t = build();
    const s = await t.start();
    expect(await code(t.svc.handleCallback({ state: s.state, error: 'access_denied', error_description: '<script>' } as never, s.binding, {}))).toBe('idp_error');
  });
  it('missing or oversized authorization code', async () => {
    const t = build();
    const s = await t.start();
    expect(await code(t.svc.handleCallback({ state: s.state }, s.binding, {}))).toBe('token_exchange_failed');
    const t2 = build();
    const s2 = await t2.start();
    expect(await code(t2.svc.handleCallback({ state: s2.state, code: 'c'.repeat(5000) }, s2.binding, {}))).toBe('token_exchange_failed');
  });
  it('token endpoint failure', async () => {
    const t = build();
    const s = await t.start();
    t.setToken({ status: 400, body: { error: 'invalid_grant' } });
    expect(await code(t.svc.handleCallback({ code: 'c', state: s.state }, s.binding, {}))).toBe('token_exchange_failed');
  });
  it('nonce mismatch (token minted for another login attempt)', async () => {
    const t = build();
    const s = await t.start();
    expect(await code(t.callback(s.state, s.binding, idToken(t.claimsFor('z'.repeat(43)))))).toBe('nonce_mismatch');
    expect(t.auth.openSession).not.toHaveBeenCalled();
  });
  it('wrong issuer, wrong audience, expired token, or a foreign signing key', async () => {
    for (const over of [{ iss: 'https://evil.example.test' }, { aud: 'other' }, { exp: nowS - 600 }]) {
      const t = build();
      const s = await t.start();
      expect(await code(t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce, over))))).toBe('id_token_invalid');
    }
    const t = build();
    const s = await t.start();
    expect(await code(t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce), otherRsa.privateKey)))).toBe('id_token_invalid');
  });
  it('email not verified, or missing', async () => {
    let t = build();
    let s = await t.start();
    expect(await code(t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce, { email_verified: false }))))).toBe('email_not_verified');
    t = build();
    s = await t.start();
    expect(await code(t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce, { email: undefined }))))).toBe('email_missing');
  });
  it('email domain outside the allowlist: refused BEFORE the identity function is called', async () => {
    const t = build();
    const s = await t.start();
    expect(await code(t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce, { email: 'mallory@evil-example.com' }))))).toBe('domain_not_allowed');
    expect(t.calls.filter((c) => /sso_complete_login/.test(c.sql))).toHaveLength(0);
  });
  it('maps the SQL refusals to codes: existing account elsewhere, JIT off, removed member, disabled user', async () => {
    const cases: Array<[string, string]> = [
      ['account_exists_elsewhere', 'account_exists_elsewhere'],
      ['jit_disabled', 'jit_disabled'],
      ['not_a_member', 'jit_disabled'],
      ['user_disabled', 'user_disabled'],
    ];
    for (const [msg, expected] of cases) {
      const t = build({ completeLogin: () => pgError(msg, '42501') });
      const s = await t.start();
      expect(await code(t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce))))).toBe(expected);
      expect(t.auth.openSession).not.toHaveBeenCalled();
    }
  });
  it('an unexpected database error becomes server_error without leaking its message', async () => {
    const t = build({ completeLogin: () => pgError('relation "secret_table" does not exist') });
    const s = await t.start();
    try {
      await t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce)));
      throw new Error('should fail');
    } catch (e) {
      expect((e as { code: string }).code).toBe('server_error');
      expect(String((e as Error).message)).not.toContain('secret_table');
    }
  });
  it('every failure after the state is consumed is audited with a reason code only (no token, code or email)', async () => {
    const t = build();
    const s = await t.start();
    await code(t.callback(s.state, s.binding, idToken(t.claimsFor('z'.repeat(43)))));
    const audit = t.calls.find((c) => /sso_audit/.test(c.sql))!;
    expect(audit.params[1]).toBe('sso.login_failed');
    expect(JSON.parse(audit.params[2] as string)).toEqual({ reason: 'nonce_mismatch' });
  });
});

describe('SsoLoginService.handleCallback: two-factor policy after SSO', () => {
  it('org requires MFA, member has none, no grace: NO session, enrol token instead', async () => {
    const t = build({ policy: { mfa_required: true } });
    const s = await t.start();
    const out = await t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce)));
    expect(out.kind).toBe('mfa_enrol');
    expect(t.auth.openSession).not.toHaveBeenCalled();
  });
  it('member with two-factor: NO session, login challenge instead', async () => {
    const t = build({ policy: { mfa_enabled: true } });
    const s = await t.start();
    const out = await t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce)));
    expect(out.kind).toBe('mfa_challenge');
    expect(t.auth.openSession).not.toHaveBeenCalled();
  });
  it('grace period running: session opens and the grace end is reported', async () => {
    const t = build({ policy: { mfa_required: true, grace_ends_at: new Date(NOW + 86_400_000) } });
    const s = await t.start();
    const out = await t.callback(s.state, s.binding, idToken(t.claimsFor(s.nonce)));
    expect(out.kind === 'session' && out.graceEndsAt).toEqual(new Date(NOW + 86_400_000));
  });
  it('IdP amr is trusted only when the org opted in', async () => {
    const off = build({ policy: { mfa_required: true } });
    let s = await off.start();
    expect((await off.callback(s.state, s.binding, idToken(off.claimsFor(s.nonce, { amr: ['pwd', 'otp'] })))).kind).toBe('mfa_enrol');
    const on = build({ policy: { mfa_required: true }, cfg: { accept_idp_mfa: true } });
    s = await on.start();
    expect((await on.callback(s.state, s.binding, idToken(on.claimsFor(s.nonce, { amr: ['pwd', 'otp'] })))).kind).toBe('session');
    const onNoClaim = build({ policy: { mfa_required: true }, cfg: { accept_idp_mfa: true } });
    s = await onNoClaim.start();
    expect((await onNoClaim.callback(s.state, s.binding, idToken(onNoClaim.claimsFor(s.nonce, { amr: ['pwd'] })))).kind).toBe('mfa_enrol');
  });
});

describe('SsoLoginService verification (owner test sign-in)', () => {
  it('links the identity for the initiating owner and returns verified, creating no session', async () => {
    const t = build();
    const { redirectUrl, binding } = await t.svc.startVerification({ orgId: ORG, userId: OWNER }, { ip: '198.51.100.1' });
    const u = new URL(redirectUrl);
    expect(t.stored[0]!.purpose).toBe('verify');
    expect(t.stored[0]!.initiator).toBe(OWNER);
    const out = await t.callback(u.searchParams.get('state')!, binding, idToken(t.claimsFor(u.searchParams.get('nonce')!, { email: 'owner@example.com' })));
    expect(out.kind).toBe('verified');
    expect(t.auth.openSession).not.toHaveBeenCalled();
    const link = t.calls.find((c) => /sso_link_for_verification/.test(c.sql))!;
    expect(link.params.slice(0, 2)).toEqual([ORG, OWNER]);
    expect(t.calls.filter((c) => /FROM sso_complete_login/.test(c.sql))).toHaveLength(0); // never creates users
  });
  it('a test sign-in by someone else is refused (verify_user_mismatch) and audited as verify_failed', async () => {
    // The SQL function refuses when the IdP email differs from the initiating owner's.
    const t = build({ linkVerification: () => pgError('verify_user_mismatch', '42501') });
    const { redirectUrl, binding } = await t.svc.startVerification({ orgId: ORG, userId: OWNER }, { ip: '198.51.100.1' });
    const u = new URL(redirectUrl);
    expect(await code(t.callback(u.searchParams.get('state')!, binding, idToken(t.claimsFor(u.searchParams.get('nonce')!, { email: 'someone.else@example.com' }))))).toBe(
      'verify_user_mismatch',
    );
    expect(t.calls.find((c) => /sso_audit/.test(c.sql))!.params[1]).toBe('sso.verify_failed');
  });
  it('the verification state cannot be used for a normal login (purpose is bound server-side)', async () => {
    const t = build();
    const { redirectUrl, binding } = await t.svc.startVerification({ orgId: ORG, userId: OWNER }, { ip: '198.51.100.1' });
    const u = new URL(redirectUrl);
    const out = await t.callback(u.searchParams.get('state')!, binding, idToken(t.claimsFor(u.searchParams.get('nonce')!, { email: 'owner@example.com' })));
    expect(out.kind).toBe('verified'); // never 'session'
  });
});
