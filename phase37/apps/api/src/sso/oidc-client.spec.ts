import { OidcClient } from './oidc-client';
import { SsoHttpError, type SsoHttpClient, type SsoHttpRequest } from './http-client';
import { s256Challenge } from './pkce';
import { SsoError } from './sso-error';

// OidcClient with a fake HTTP client: no network. Written, not run.

const ISS = 'https://idp.example.test';
const doc = (over: Record<string, unknown> = {}) => ({
  issuer: ISS,
  authorization_endpoint: `${ISS}/authorize`,
  token_endpoint: `${ISS}/token`,
  jwks_uri: `${ISS}/jwks`,
  id_token_signing_alg_values_supported: ['RS256'],
  code_challenge_methods_supported: ['S256'],
  ...over,
});

function fake(handler: (r: SsoHttpRequest) => { status: number; body: unknown } | Error) {
  const requests: SsoHttpRequest[] = [];
  const http: SsoHttpClient = {
    request: async (r) => {
      requests.push(r);
      const out = handler(r);
      if (out instanceof Error) throw out;
      return { status: out.status, body: typeof out.body === 'string' ? out.body : JSON.stringify(out.body) };
    },
  };
  return { client: new OidcClient(http), requests };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof SsoError ? e.code : 'other';
  }
  return undefined;
};

describe('OidcClient.discover', () => {
  it('reads the well-known document and returns validated endpoints', async () => {
    const { client, requests } = fake(() => ({ status: 200, body: doc() }));
    const e = await client.discover(ISS);
    expect(requests[0]!.url).toBe(`${ISS}/.well-known/openid-configuration`);
    expect(e).toMatchObject({ tokenEndpoint: `${ISS}/token`, jwksUri: `${ISS}/jwks`, tokenAuthMethod: 'client_secret_basic' });
  });
  it('keeps a path component of the issuer (multi-tenant IdPs)', async () => {
    const iss = `${ISS}/tenant-1/v2.0`;
    const { client, requests } = fake(() => ({ status: 200, body: doc({ issuer: iss }) }));
    await client.discover(iss);
    expect(requests[0]!.url).toBe(`${iss}/.well-known/openid-configuration`);
  });
  it('refuses a document whose issuer differs from the one requested (impersonation / mix-up)', async () => {
    const { client } = fake(() => ({ status: 200, body: doc({ issuer: 'https://evil.example.test' }) }));
    expect(await codeOf(client.discover(ISS))).toBe('discovery_failed');
  });
  it('refuses an unsafe issuer BEFORE any request is made', async () => {
    const { client, requests } = fake(() => ({ status: 200, body: doc() }));
    for (const iss of ['https://169.254.169.254', 'https://localhost', 'http://idp.example.test']) {
      expect(await codeOf(client.discover(iss))).toBe('discovery_failed');
    }
    expect(requests).toHaveLength(0);
  });
  it('refuses endpoints in the document that point at internal addresses', async () => {
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
      const { client } = fake(() => ({ status: 200, body: doc({ [k]: 'https://169.254.169.254/x' }) }));
      expect(await codeOf(client.discover(ISS))).toBe('discovery_failed');
    }
  });
  it('refuses missing endpoints, non-200, non-JSON and network errors', async () => {
    expect(await codeOf(fake(() => ({ status: 200, body: doc({ token_endpoint: undefined }) })).client.discover(ISS))).toBe('discovery_failed');
    expect(await codeOf(fake(() => ({ status: 404, body: '' })).client.discover(ISS))).toBe('discovery_failed');
    expect(await codeOf(fake(() => ({ status: 200, body: 'not json' })).client.discover(ISS))).toBe('discovery_failed');
    expect(await codeOf(fake(() => new SsoHttpError('timeout')).client.discover(ISS))).toBe('discovery_failed');
  });
  it('refuses an IdP that does not support PKCE S256 or any allowed signing algorithm', async () => {
    expect(await codeOf(fake(() => ({ status: 200, body: doc({ code_challenge_methods_supported: ['plain'] }) })).client.discover(ISS))).toBe('discovery_failed');
    expect(await codeOf(fake(() => ({ status: 200, body: doc({ id_token_signing_alg_values_supported: ['HS256', 'none'] }) })).client.discover(ISS))).toBe('discovery_failed');
  });
  it('chooses client_secret_post only when basic is not offered', async () => {
    const { client } = fake(() => ({ status: 200, body: doc({ token_endpoint_auth_methods_supported: ['client_secret_post'] }) }));
    expect((await client.discover(ISS)).tokenAuthMethod).toBe('client_secret_post');
  });
});

describe('OidcClient.buildAuthorizationUrl', () => {
  it('sets code flow, scopes, state, nonce and the S256 challenge (never the verifier)', () => {
    const { client } = fake(() => ({ status: 200, body: {} }));
    const verifier = 'v'.repeat(43);
    const u = new URL(
      client.buildAuthorizationUrl({
        authorizationEndpoint: `${ISS}/authorize`,
        clientId: 'cid',
        redirectUri: 'https://api.example.test/v1/auth/sso/callback',
        state: 's'.repeat(43),
        nonce: 'n'.repeat(43),
        codeVerifier: verifier,
      }),
    );
    expect(u.searchParams.get('response_type')).toBe('code');
    expect(u.searchParams.get('scope')).toBe('openid email profile');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('code_challenge')).toBe(s256Challenge(verifier));
    expect(u.toString()).not.toContain(verifier);
  });
  it('S256 matches the RFC 7636 appendix B vector', () => {
    expect(s256Challenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
});

describe('OidcClient.exchangeCode', () => {
  const base = {
    tokenEndpoint: `${ISS}/token`,
    clientId: 'cid',
    clientSecret: 'fake-secret-with:colon&amp',
    redirectUri: 'https://api.example.test/v1/auth/sso/callback',
    code: 'fake-auth-code',
    codeVerifier: 'v'.repeat(43),
  };
  it('POSTs a form with the verifier and uses Basic auth with form-urlencoded credentials', async () => {
    const { client, requests } = fake(() => ({ status: 200, body: { id_token: 'a.b.c', access_token: 'ignored' } }));
    const out = await client.exchangeCode(base);
    expect(out).toEqual({ idToken: 'a.b.c' }); // the access token is never returned
    const r = requests[0]!;
    const form = new URLSearchParams(r.body);
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code_verifier')).toBe(base.codeVerifier);
    expect(form.get('client_secret')).toBeNull();
    const cred = Buffer.from(r.headers!.Authorization!.replace('Basic ', ''), 'base64').toString('utf8');
    expect(cred).toBe(`cid:${encodeURIComponent(base.clientSecret)}`);
  });
  it('client_secret_post puts the secret in the body instead', async () => {
    const { client, requests } = fake(() => ({ status: 200, body: { id_token: 'a.b.c' } }));
    await client.exchangeCode({ ...base, authMethod: 'client_secret_post' });
    expect(new URLSearchParams(requests[0]!.body).get('client_secret')).toBe(base.clientSecret);
    expect(requests[0]!.headers!.Authorization).toBeUndefined();
  });
  it('failure never carries the response body, the code or the secret', async () => {
    const { client } = fake(() => ({ status: 400, body: { error: 'invalid_grant', error_description: `bad code fake-auth-code ${base.clientSecret}` } }));
    try {
      await client.exchangeCode(base);
      throw new Error('should fail');
    } catch (e) {
      expect(e).toBeInstanceOf(SsoError);
      const text = `${(e as SsoError).message} ${(e as SsoError).detail ?? ''}`;
      expect(text).not.toContain('fake-auth-code');
      expect(text).not.toContain(base.clientSecret);
      expect((e as SsoError).code).toBe('token_exchange_failed');
    }
  });
  it('fails when there is no id_token, bad JSON, or a network error', async () => {
    expect(await codeOf(fake(() => ({ status: 200, body: { access_token: 'x' } })).client.exchangeCode(base))).toBe('token_exchange_failed');
    expect(await codeOf(fake(() => ({ status: 200, body: '<html>' })).client.exchangeCode(base))).toBe('token_exchange_failed');
    expect(await codeOf(fake(() => new SsoHttpError('timeout')).client.exchangeCode(base))).toBe('token_exchange_failed');
  });
});

describe('OidcClient.getJwks', () => {
  it('caches for 5 minutes, refreshes on demand, and rejects a non-JWKS document', async () => {
    let n = 0;
    const { client, requests } = fake(() => ({ status: 200, body: { keys: [{ kty: 'RSA', kid: String(++n) }] } }));
    let t = 1_000;
    client.now = () => t;
    expect((await client.getJwks(`${ISS}/jwks`)).keys[0]!.kid).toBe('1');
    expect((await client.getJwks(`${ISS}/jwks`)).keys[0]!.kid).toBe('1');
    expect(requests).toHaveLength(1);
    expect((await client.getJwks(`${ISS}/jwks`, true)).keys[0]!.kid).toBe('2');
    t += 5 * 60 * 1000 + 1;
    expect((await client.getJwks(`${ISS}/jwks`)).keys[0]!.kid).toBe('3');
    expect(await codeOf(fake(() => ({ status: 200, body: { nokeys: true } })).client.getJwks(`${ISS}/x`))).toBe('id_token_invalid');
  });
});
