import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GithubApiError } from '../github/github-app.client';
import { GithubWriteClient } from './github-write.client';
import { GithubWriteRefusal } from './write-guards';

// Written, not run. Everything here is fake; fetch is replaced, no network is used.
const FAKE_TOKEN = 'ghs_FAKE_TOKEN_FOR_TESTS_ONLY_0123456789';
const SHA = 'a'.repeat(40);
const REPO = 'octo/demo';
const savedEnv = { ...process.env };
const savedFetch = globalThis.fetch;

type Call = { url: string; init: RequestInit };
let calls: Call[];

function mockFetch(handler: (url: string, init: RequestInit) => { status?: number; body?: unknown }): void {
  calls = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = handler(url, init);
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

beforeAll(() => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.GITHUB_APP_ID = '12345';
  process.env.GITHUB_APP_SLUG = 'test-app';
  process.env.GITHUB_APP_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.GITHUB_WEBHOOK_SECRET = 'test-only-fake-webhook-secret-0123456789-XXXX';
  process.env.GITHUB_STATE_SECRET = 'test-only-fake-state-secret-0123456789-XXXXXX';
  delete process.env.GITHUB_API_BASE;
});
afterAll(() => {
  process.env = savedEnv;
  globalThis.fetch = savedFetch;
});

describe('GithubWriteClient surface', () => {
  it('exposes exactly the create-only operations: no update-ref, delete-ref, merge or contents API', () => {
    const methods = Object.getOwnPropertyNames(GithubWriteClient.prototype).filter((n) => n !== 'constructor' && !n.startsWith('request'));
    expect(methods.sort()).toEqual(
      ['createBlob', 'createBranch', 'createCommit', 'createPullRequest', 'createTree', 'getCommitTree', 'getRepo', 'mintWriteToken'].sort(),
    );
  });
  it('the source never builds a PATCH/PUT/DELETE request, a merge call, or a force flag', () => {
    const src = readFileSync(join(__dirname, 'github-write.client.ts'), 'utf8');
    expect(src).not.toMatch(/method:\s*'(PATCH|PUT|DELETE)'/);
    expect(src).not.toMatch(/\/merge/);
    expect(src).not.toMatch(/force\s*:/);
    expect(src).not.toMatch(/git\/refs\/heads/); // no ref update/delete path (those use /git/refs/heads/<name>)
    expect(src).not.toMatch(/\/contents\//); // no contents API (that API can write straight to a branch)
  });
});

describe('mintWriteToken (invariant 5)', () => {
  it('asks for one repository and exactly the three permissions, authenticated with the App JWT', async () => {
    mockFetch(() => ({ status: 201, body: { token: FAKE_TOKEN, expires_at: '2026-12-01T11:00:00Z' } }));
    const token = await new GithubWriteClient().mintWriteToken(42, 777);
    expect(token).toBe(FAKE_TOKEN);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.github.com/app/installations/42/access_tokens');
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      repository_ids: [777],
      permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' },
    });
    const auth = (calls[0]!.init.headers as Record<string, string>).Authorization!;
    expect(auth.startsWith('Bearer ')).toBe(true);
    expect(auth.split('.')).toHaveLength(3); // a JWT, not an installation token
    expect(calls[0]!.init.redirect).toBe('manual');
  });
  it('rejects a bad installation or repository id before any request', async () => {
    mockFetch(() => ({ body: {} }));
    await expect(new GithubWriteClient().mintWriteToken('4x', 1)).rejects.toThrow();
    await expect(new GithubWriteClient().mintWriteToken(1, 0)).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe('branch creation (invariants 3 and 4)', () => {
  it('refuses the default branch, protected names and any non audit/fix name WITHOUT calling GitHub', async () => {
    mockFetch(() => ({ body: {} }));
    const c = new GithubWriteClient();
    for (const b of ['main', 'master', 'release/1', 'audit/fix-xyz', 'feature/x']) {
      await expect(c.createBranch(FAKE_TOKEN, REPO, b, SHA, { defaultBranch: 'main' })).rejects.toBeInstanceOf(GithubWriteRefusal);
    }
    expect(calls).toHaveLength(0);
  });
  it('creates refs/heads/audit/fix-<hex> with a POST to /git/refs and nothing else', async () => {
    mockFetch(() => ({ status: 201, body: { object: { sha: SHA } } }));
    await new GithubWriteClient().createBranch(FAKE_TOKEN, REPO, 'audit/fix-0123456789ab', SHA, { defaultBranch: 'main' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.github.com/repos/octo/demo/git/refs');
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ ref: 'refs/heads/audit/fix-0123456789ab', sha: SHA });
  });
  it('an existing branch (422) is a refusal, and is never retried with a different method', async () => {
    mockFetch(() => ({ status: 422, body: { message: 'Reference already exists' } }));
    await expect(
      new GithubWriteClient().createBranch(FAKE_TOKEN, REPO, 'audit/fix-0123456789ab', SHA, { defaultBranch: 'main' }),
    ).rejects.toMatchObject({ code: 'branch_already_exists' });
    expect(calls).toHaveLength(1);
  });
  it('a pull request cannot be opened from a non-fix head', async () => {
    mockFetch(() => ({ body: {} }));
    await expect(
      new GithubWriteClient().createPullRequest(FAKE_TOKEN, REPO, { title: 't', body: 'b', head: 'main', base: 'develop' }),
    ).rejects.toBeInstanceOf(GithubWriteRefusal);
    expect(calls).toHaveLength(0);
  });
  it('opens the PR into the given base with the fix branch as head', async () => {
    mockFetch(() => ({ status: 201, body: { number: 9, head: { sha: SHA } } }));
    const pr = await new GithubWriteClient().createPullRequest(FAKE_TOKEN, REPO, {
      title: 't',
      body: 'b',
      head: 'audit/fix-0123456789ab',
      base: 'main',
    });
    expect(pr).toEqual({ number: 9, headSha: SHA });
    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({ head: 'audit/fix-0123456789ab', base: 'main' });
  });
});

describe('secrets never leak (invariant 6)', () => {
  it('an error response that echoes the token does not put it in the thrown error', async () => {
    mockFetch(() => ({ status: 500, body: { message: `bad credentials ${FAKE_TOKEN}`, token: FAKE_TOKEN } }));
    let err: unknown;
    try {
      await new GithubWriteClient().createBlob(FAKE_TOKEN, REPO, 'content');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(GithubApiError);
    const text = `${(err as Error).message} ${JSON.stringify(err)} ${(err as Error).stack ?? ''}`;
    expect(text).not.toContain(FAKE_TOKEN);
    expect(text).not.toContain('github.com/repos');
  });
  it('a success body with an unexpected shape does not quote the response', async () => {
    mockFetch(() => ({ status: 201, body: { token: FAKE_TOKEN, unexpected: true } }));
    const err = await new GithubWriteClient().createBlob(FAKE_TOKEN, REPO, 'c').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GithubApiError);
    expect((err as Error).message).not.toContain(FAKE_TOKEN);
  });
  it('a redirect is a failure and is not followed', async () => {
    mockFetch(() => ({ status: 302, body: {} }));
    await expect(new GithubWriteClient().getRepo(FAKE_TOKEN, REPO)).rejects.toBeInstanceOf(GithubApiError);
    expect(calls).toHaveLength(1);
  });
  it('the client source never logs', () => {
    const src = readFileSync(join(__dirname, 'github-write.client.ts'), 'utf8');
    expect(src).not.toMatch(/console\.|logger\.|Logger/);
  });
});

describe('repository name validation', () => {
  it('rejects names that could escape the path', async () => {
    mockFetch(() => ({ body: {} }));
    for (const r of ['../x/y', 'a/b/c', 'a', 'a/..', 'a/b?x=1', 'a/b#h']) {
      await expect(new GithubWriteClient().getRepo(FAKE_TOKEN, r)).rejects.toThrow();
    }
    expect(calls).toHaveLength(0);
  });
});
