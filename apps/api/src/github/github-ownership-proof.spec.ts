import { generateKeyPairSync } from 'node:crypto';
import { GithubApiError, GithubAppClient } from './github-app.client';
import { GithubNotConfiguredException, GithubOAuthConfiguredGuard } from './github-configured.guard';
import { isGithubOAuthConfigured } from './github.config';
import { StateService } from './state.service';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const ENV = {
  NODE_ENV: 'test',
  GITHUB_APP_ID: '1',
  GITHUB_APP_SLUG: 'app',
  GITHUB_APP_PRIVATE_KEY: privateKey,
  GITHUB_WEBHOOK_SECRET: 'w'.repeat(32),
  GITHUB_STATE_SECRET: 's'.repeat(32),
  GITHUB_CLIENT_ID: 'Iv1.fakeclientid',
  GITHUB_CLIENT_SECRET: 'fake-client-secret',
  GITHUB_API_BASE: 'http://localhost:9911',
  GITHUB_OAUTH_BASE: 'http://localhost:9912',
};

describe('OAuth config + guard', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('needs both client id and secret; blank counts as unset', () => {
    expect(isGithubOAuthConfigured({})).toBe(false);
    expect(isGithubOAuthConfigured({ GITHUB_CLIENT_ID: 'a' })).toBe(false);
    expect(isGithubOAuthConfigured({ GITHUB_CLIENT_ID: 'a', GITHUB_CLIENT_SECRET: ' ' })).toBe(false);
    expect(isGithubOAuthConfigured({ GITHUB_CLIENT_ID: 'a', GITHUB_CLIENT_SECRET: 'b' })).toBe(true);
  });

  it('answers 503 github_not_configured for the link flow when unset, passes when set', () => {
    delete process.env.GITHUB_CLIENT_ID;
    delete process.env.GITHUB_CLIENT_SECRET;
    const g = new GithubOAuthConfiguredGuard();
    expect(() => g.canActivate()).toThrow(GithubNotConfiguredException);
    try {
      g.canActivate();
    } catch (e) {
      expect((e as GithubNotConfiguredException).getStatus()).toBe(503);
      expect(JSON.stringify((e as GithubNotConfiguredException).getResponse())).toContain('github_not_configured');
    }
    process.env.GITHUB_CLIENT_ID = 'a';
    process.env.GITHUB_CLIENT_SECRET = 'b';
    expect(g.canActivate()).toBe(true);
  });
});

describe('state nonce', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  it('verify returns a stable nonce that differs between states', () => {
    Object.assign(process.env, ENV);
    const s = new StateService();
    const b = { userId: '11111111-1111-4111-8111-111111111111', orgId: '22222222-2222-4222-8222-222222222222' };
    const a1 = s.sign(b);
    const a2 = s.sign(b);
    expect(s.verify(a1, b).nonce).toBe(s.verify(a1, b).nonce);
    expect(s.verify(a1, b).nonce).not.toBe(s.verify(a2, b).nonce);
  });
});

describe('GithubAppClient ownership-proof calls (fake fetch)', () => {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  const USER_TOKEN = 'ghu_FAKE_user_token_for_tests_only';
  const client = new GithubAppClient();
  let calls: { url: string; init: RequestInit }[];
  const reply = (...bodies: unknown[]) => {
    globalThis.fetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      const b = bodies.shift();
      return new Response(JSON.stringify(b), { status: 200 });
    }) as never;
  };
  beforeEach(() => {
    Object.assign(process.env, ENV);
    calls = [];
  });
  afterEach(() => {
    process.env = { ...saved };
    globalThis.fetch = realFetch;
  });

  it('exchanges the code at the OAuth base without an Authorization header', async () => {
    reply({ access_token: USER_TOKEN, token_type: 'bearer' });
    await expect(client.exchangeOAuthCode('abc123')).resolves.toEqual({ accessToken: USER_TOKEN });
    expect(calls[0]!.url).toBe('http://localhost:9912/login/oauth/access_token');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ client_id: 'Iv1.fakeclientid', client_secret: 'fake-client-secret', code: 'abc123' });
  });

  it('a GitHub error body (200 with error) fails without echoing it; bad code charset never reaches the network', async () => {
    reply({ error: 'bad_verification_code', error_description: 'secret-ish' });
    const err = await client.exchangeOAuthCode('abc123').catch((e) => e);
    expect(err).toBeInstanceOf(GithubApiError);
    expect(String(err.message)).not.toContain('bad_verification_code');
    calls = [];
    await expect(client.exchangeOAuthCode('a b/../c')).rejects.toBeInstanceOf(GithubApiError);
    expect(calls).toHaveLength(0);
  });

  it('getAuthenticatedUser sends the user token as bearer to the API base', async () => {
    reply({ id: 5, login: 'octocat' });
    await expect(client.getAuthenticatedUser(USER_TOKEN)).resolves.toEqual({ id: 5, login: 'octocat' });
    expect(calls[0]!.url).toBe('http://localhost:9911/user');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${USER_TOKEN}`);
  });

  it('userCanAccessInstallation finds the id (also on a later page) and says false otherwise', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i }));
    reply({ installations: full }, { installations: [{ id: 42 }] });
    await expect(client.userCanAccessInstallation(USER_TOKEN, '42')).resolves.toBe(true);
    expect(calls).toHaveLength(2);
    reply({ installations: [{ id: 7 }] });
    await expect(client.userCanAccessInstallation(USER_TOKEN, '42')).resolves.toBe(false);
    await expect(client.userCanAccessInstallation(USER_TOKEN, '4/2')).rejects.toThrow();
  });

  it('an HTTP failure carries the status only, never the token', async () => {
    globalThis.fetch = jest.fn(async () => new Response('{}', { status: 401 })) as never;
    const err = await client.getAuthenticatedUser(USER_TOKEN).catch((e) => e);
    expect(err).toMatchObject({ status: 401 });
    expect(String(err.message)).not.toContain(USER_TOKEN);
  });
});
