import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { GithubApiError, GithubAppClient, buildAppJwt } from './github-app.client';
import { assertSafeApiBase } from './github.config';

// A throwaway key generated for this test run only; nothing here is a real credential.
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const NOW = 1_800_000_000;
const FAKE_TOKEN = 'ghs_FAKE_installation_token_for_tests_only';

const decode = (part: string): Record<string, unknown> => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

describe('buildAppJwt', () => {
  const jwt = buildAppJwt({ appId: '123456', privateKeyPem: privateKey }, NOW);
  const [h, c, s] = jwt.split('.') as [string, string, string];

  it('has an RS256 header', () => {
    expect(decode(h)).toEqual({ alg: 'RS256', typ: 'JWT' });
  });

  it('carries iss = app id, iat in the past, exp within 10 minutes of now', () => {
    const claims = decode(c) as { iss: string; iat: number; exp: number };
    expect(claims.iss).toBe('123456');
    expect(claims.iat).toBeLessThanOrEqual(NOW); // clock-drift allowance
    expect(claims.exp).toBeGreaterThan(NOW);
    expect(claims.exp - NOW).toBeLessThanOrEqual(600); // GitHub rejects exp more than 10 minutes ahead
  });

  it('is signed with RSA-SHA256 and verifies with the public key', () => {
    const ok = verify('RSA-SHA256', Buffer.from(`${h}.${c}`), createPublicKey(publicKey), Buffer.from(s, 'base64url'));
    expect(ok).toBe(true);
  });

  it('a modified claim set no longer verifies', () => {
    const evil = Buffer.from(JSON.stringify({ ...decode(c), iss: '999' })).toString('base64url');
    expect(verify('RSA-SHA256', Buffer.from(`${h}.${evil}`), createPublicKey(publicKey), Buffer.from(s, 'base64url'))).toBe(false);
  });
});

describe('assertSafeApiBase', () => {
  it('accepts https and strips a trailing slash', () => {
    expect(assertSafeApiBase('https://api.github.com/', 'production')).toBe('https://api.github.com');
  });
  it('refuses plain http outside tests, and non-loopback http in tests', () => {
    expect(() => assertSafeApiBase('http://localhost:9999', 'production')).toThrow(/https/);
    expect(() => assertSafeApiBase('http://evil.example', 'test')).toThrow(/https/);
  });
  it('allows loopback http only when NODE_ENV is test', () => {
    expect(assertSafeApiBase('http://localhost:9999', 'test')).toBe('http://localhost:9999');
  });
  it('refuses credentials, query and garbage', () => {
    expect(() => assertSafeApiBase('https://user:pw@api.github.com', 'test')).toThrow();
    expect(() => assertSafeApiBase('https://api.github.com?x=1', 'test')).toThrow();
    expect(() => assertSafeApiBase('not a url', 'test')).toThrow();
  });
});

describe('GithubAppClient', () => {
  const saved = { ...process.env };
  const client = new GithubAppClient();
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    process.env.GITHUB_APP_ID = '123456';
    process.env.GITHUB_APP_SLUG = 'example-audit-app';
    // One-line form with literal \n, as it appears in many .env files.
    process.env.GITHUB_APP_PRIVATE_KEY = privateKey.replace(/\n/g, '\\n');
    process.env.GITHUB_WEBHOOK_SECRET = 'fake-webhook-secret-0000000000000000';
    process.env.GITHUB_STATE_SECRET = 'fake-state-secret-00000000000000000';
    delete process.env.GITHUB_API_BASE;
    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    process.env = { ...saved };
  });

  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

  it('mints a clone token restricted to one repository with contents:read only', async () => {
    fetchSpy.mockResolvedValue(json({ token: FAKE_TOKEN, expires_at: '2030-01-01T00:00:00Z' }, 201));
    const t = await client.createInstallationToken('42', { repositoryIds: [777], permissions: { contents: 'read' } });
    expect(t).toEqual({ token: FAKE_TOKEN, expiresAt: '2030-01-01T00:00:00Z' });

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.github.com/app/installations/42/access_tokens');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ permissions: { contents: 'read' }, repository_ids: [777] });
    expect(init.redirect).toBe('manual');
    // The credential on this call is the App JWT, never a previous installation token.
    expect((init.headers as Record<string, string>).Authorization).toMatch(/^Bearer eyJ/);
  });

  it('always sends an explicit permissions map for browse tokens (never inherits write)', async () => {
    fetchSpy.mockResolvedValue(json({ token: FAKE_TOKEN, expires_at: '2030-01-01T00:00:00Z' }, 201));
    await client.browseToken('42');
    const body = JSON.parse((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.permissions).toEqual({ metadata: 'read', contents: 'read' });
  });

  it('rejects a non-numeric installation id and bad repository names before any request', async () => {
    await expect(client.getInstallation('1/../../x')).rejects.toThrow();
    await expect(client.listBranches(FAKE_TOKEN, '../etc/passwd')).rejects.toThrow('invalid repository name');
    await expect(client.listBranches(FAKE_TOKEN, 'a/b/c')).rejects.toThrow('invalid repository name');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('never puts a token or response body in an error', async () => {
    // GitHub answers an error whose body (hypothetically) echoes the token: it must not reach the error message.
    fetchSpy.mockResolvedValue(json({ message: `bad credentials ${FAKE_TOKEN}` }, 401));
    let err: unknown;
    try {
      await client.listCommits(FAKE_TOKEN, 'octo/repo', 'main');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(GithubApiError);
    expect((err as GithubApiError).status).toBe(401);
    expect(String((err as Error).message)).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify(err)).not.toContain(FAKE_TOKEN);
  });

  it('does not follow redirects (treated as failure)', async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 301, headers: { location: 'https://evil.example/' } }));
    await expect(client.getInstallation('42')).rejects.toMatchObject({ status: 301 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('turns a network failure into GithubApiError(0) without echoing the cause', async () => {
    fetchSpy.mockRejectedValue(new Error(`connect ECONNREFUSED with ${FAKE_TOKEN}`));
    const err = await client.getInstallation('42').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GithubApiError);
    expect((err as GithubApiError).status).toBe(0);
    expect(String((err as Error).message)).not.toContain(FAKE_TOKEN);
  });

  it('aborts a response bigger than the size cap', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk); // endless 1 MB chunks
      },
    });
    fetchSpy.mockResolvedValue(new Response(stream, { status: 200 }));
    await expect(client.getInstallation('42')).rejects.toBeInstanceOf(GithubApiError);
  });

  it('rejects a response with an unexpected shape without quoting it', async () => {
    fetchSpy.mockResolvedValue(json({ token: 123 }, 201));
    const err = await client.createInstallationToken('42', { permissions: { contents: 'read' } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GithubApiError);
    expect(String((err as Error).message)).toContain('unexpected shape');
  });

  it('resolves a branch with slashes through an encoded ref path', async () => {
    fetchSpy.mockResolvedValue(json({ object: { sha: 'a'.repeat(40) } }));
    await client.resolveBranchSha(FAKE_TOKEN, 'octo/repo', 'feature/x y');
    expect((fetchSpy.mock.calls[0] as [string])[0]).toBe('https://api.github.com/repos/octo/repo/git/ref/heads/feature/x%20y');
  });
});
