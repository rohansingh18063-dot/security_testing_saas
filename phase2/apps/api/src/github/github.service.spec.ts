import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { GithubApiError } from './github-app.client';
import { mapPermissions, toInstallationDto } from './github-mappers';
import { GithubCallbackError, GithubService } from './github.service';
import { StateService } from './state.service';

const USER = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const OTHER_ORG = '33333333-3333-4333-8333-333333333333';
const INST = '44444444-4444-4444-8444-444444444444';
const owner = { userId: USER, orgId: ORG, role: 'owner' as const, sessionId: 's' };
const member = { ...owner, role: 'member' as const };

const ENV = {
  GITHUB_APP_ID: '123456',
  GITHUB_APP_SLUG: 'example-audit-app',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN RSA PRIVATE KEY-----\\nFAKE\\n-----END RSA PRIVATE KEY-----',
  GITHUB_WEBHOOK_SECRET: 'fake-webhook-secret-0000000000000000',
  GITHUB_STATE_SECRET: 'fake-state-secret-00000000000000000',
};

/**
 * Fake DbService. `installations` = rows RLS lets this org see; `otherOrgs` = what github_webhook_find_org returns;
 * `repos` = the repo cache. Every statement is recorded with its parameters.
 */
function makeDb(opts: { installations?: unknown[]; otherOrgs?: string[]; repos?: unknown[]; deleteRows?: unknown[] } = {}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('github_webhook_find_org')) return { rows: (opts.otherOrgs ?? []).map((org_id) => ({ org_id })) };
    if (sql.includes('FROM github_installations WHERE id = $1')) return { rows: opts.installations ?? [] };
    if (sql.startsWith('DELETE FROM github_installations')) return { rows: opts.deleteRows ?? [] };
    if (sql.includes('FROM github_repos')) return { rows: opts.repos ?? [] };
    if (sql.includes('INSERT INTO github_installations')) return { rows: [{ id: INST }] };
    return { rows: [] };
  });
  const client = { query };
  return {
    calls,
    db: {
      withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn(client)),
      withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn(client)),
    },
  };
}

function makeService(db: unknown, app: Record<string, jest.Mock> = {}) {
  const sync = { syncForUser: jest.fn() };
  const state = new StateService();
  return { svc: new GithubService(db as never, app as never, state, sync as never), state, app, sync };
}

describe('permission mapping', () => {
  it('maps contents/metadata/pull_requests and never invents a higher level', () => {
    expect(mapPermissions({ contents: 'read', metadata: 'read', pull_requests: 'none' })).toEqual({
      contents: 'read',
      metadata: 'read',
      pullRequests: 'none',
    });
    expect(mapPermissions({ contents: 'write', pull_requests: 'write' })).toEqual({ contents: 'write', metadata: 'none', pullRequests: 'write' });
    expect(mapPermissions({ contents: 'admin' }).contents).toBe('write'); // admin can write: shown as write
    expect(mapPermissions({ contents: 'banana' }).contents).toBe('none'); // unknown never shows as readable
    expect(mapPermissions(null)).toEqual({ contents: 'none', metadata: 'none', pullRequests: 'none' });
  });

  it('builds the installation DTO without GitHub installation id or tokens', () => {
    const dto = toInstallationDto({
      id: INST,
      account_login: 'octo',
      account_type: 'Organization',
      repository_selection: 'selected',
      permissions: { contents: 'read', metadata: 'read', pull_requests: 'none' },
      created_at: new Date('2030-01-01T00:00:00Z'),
    });
    expect(dto).toEqual({
      id: INST,
      accountLogin: 'octo',
      accountType: 'Organization',
      repositorySelection: 'selected',
      permissions: { contents: 'read', metadata: 'read', pullRequests: 'none' },
      createdAt: '2030-01-01T00:00:00.000Z',
    });
  });
});

describe('GithubService', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    Object.assign(process.env, ENV);
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  describe('install url', () => {
    it('is owner only', () => {
      expect(() => makeService(makeDb().db).svc.installUrl(member)).toThrow(ForbiddenException);
    });

    it('returns a github.com URL with a signed state bound to the session user and org', () => {
      const { svc, state } = makeService(makeDb().db);
      const { url } = svc.installUrl(owner);
      const u = new URL(url);
      expect(u.origin + u.pathname).toBe('https://github.com/apps/example-audit-app/installations/new');
      const s = u.searchParams.get('state')!;
      expect(() => state.verify(s, { userId: USER, orgId: ORG })).not.toThrow();
      expect(() => state.verify(s, { userId: USER, orgId: OTHER_ORG })).toThrow(); // not replayable into another org
    });
  });

  describe('callback', () => {
    const validState = (): string => new StateService().sign({ userId: USER, orgId: ORG });
    const ghInstallation = {
      id: 42,
      account: { login: 'octo', type: 'Organization' },
      repository_selection: 'selected' as const,
      permissions: { contents: 'read', metadata: 'read' },
      suspended_at: null,
    };

    it('rejects members, tampered state and state from another user, without calling GitHub', async () => {
      const app = { getInstallation: jest.fn() };
      const { svc } = makeService(makeDb().db, app);
      await expect(svc.linkInstallation(member, '42', validState())).rejects.toMatchObject({ code: 'forbidden' });
      await expect(svc.linkInstallation(owner, '42', validState() + 'x')).rejects.toMatchObject({ code: 'invalid_state' });
      await expect(svc.linkInstallation(owner, '42', undefined)).rejects.toMatchObject({ code: 'invalid_state' });
      const foreign = new StateService().sign({ userId: '99999999-9999-4999-8999-999999999999', orgId: ORG });
      await expect(svc.linkInstallation(owner, '42', foreign)).rejects.toBeInstanceOf(GithubCallbackError);
      expect(app.getInstallation).not.toHaveBeenCalled();
    });

    it('rejects a non-numeric installation id before calling GitHub', async () => {
      const app = { getInstallation: jest.fn() };
      const { svc } = makeService(makeDb().db, app);
      await expect(svc.linkInstallation(owner, '42/../x', validState())).rejects.toMatchObject({ code: 'invalid_installation' });
      await expect(svc.linkInstallation(owner, undefined, validState())).rejects.toMatchObject({ code: 'invalid_installation' });
      expect(app.getInstallation).not.toHaveBeenCalled();
    });

    it('maps a GitHub 404 to not_found and other GitHub failures to github_error', async () => {
      const app = { getInstallation: jest.fn().mockRejectedValueOnce(new GithubApiError(404, 'x')).mockRejectedValueOnce(new GithubApiError(500, 'x')) };
      const { svc } = makeService(makeDb().db, app);
      await expect(svc.linkInstallation(owner, '42', validState())).rejects.toMatchObject({ code: 'not_found' });
      await expect(svc.linkInstallation(owner, '42', validState())).rejects.toMatchObject({ code: 'github_error' });
    });

    it('refuses an installation already linked by ANOTHER org (first link wins)', async () => {
      const m = makeDb({ otherOrgs: [OTHER_ORG] });
      const app = { getInstallation: jest.fn().mockResolvedValue(ghInstallation) };
      const { svc } = makeService(m.db, app);
      await expect(svc.linkInstallation(owner, '42', validState())).rejects.toMatchObject({ code: 'conflict' });
      expect(m.calls.some((c) => c.sql.includes('INSERT INTO github_installations'))).toBe(false);
    });

    it('links with bound parameters, stores normalised permissions and writes an audit row', async () => {
      const m = makeDb({ otherOrgs: [ORG] }); // re-linking by the same org is fine
      const app = { getInstallation: jest.fn().mockResolvedValue(ghInstallation) };
      const { svc } = makeService(m.db, app);
      await svc.linkInstallation(owner, '42', validState());
      const ins = m.calls.find((c) => c.sql.includes('INSERT INTO github_installations'))!;
      expect(ins.params[0]).toBe(ORG); // org from the session, never from the query string
      expect(ins.params[1]).toBe('42');
      expect(JSON.parse(ins.params[5] as string)).toEqual({ contents: 'read', metadata: 'read', pull_requests: 'none' });
      expect(ins.sql).toContain('ON CONFLICT (org_id, installation_id)');
      expect(m.calls.some((c) => c.sql.includes('INSERT INTO audit_log'))).toBe(true);
    });
  });

  describe('foreign or missing rows are 404 (no existence leak)', () => {
    it('listRepos for an installation of another org (invisible under RLS)', async () => {
      const app = { browseToken: jest.fn(), listRepos: jest.fn() };
      const { svc } = makeService(makeDb({ installations: [] }).db, app);
      await expect(svc.listRepos(owner, INST)).rejects.toBeInstanceOf(NotFoundException);
      expect(app.browseToken).not.toHaveBeenCalled(); // no GitHub token is minted for a row we cannot see
    });

    it('a non-UUID installation id is a 404 without touching the database', async () => {
      const m = makeDb();
      const { svc } = makeService(m.db);
      await expect(svc.listRepos(owner, "1' OR '1'='1")).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.listBranches(owner, undefined, '777')).rejects.toBeInstanceOf(NotFoundException);
      expect(m.db.withTenant).not.toHaveBeenCalled();
    });

    it('branches/commits for a repo that does not belong to this installation', async () => {
      const app = { browseToken: jest.fn().mockResolvedValue({ token: 't' }), listRepos: jest.fn().mockResolvedValue({ repos: [], truncated: false }), listBranches: jest.fn() };
      const m = makeDb({ installations: [{ id: INST, installation_id: '42', suspended: false }], repos: [] });
      const { svc } = makeService(m.db, app);
      await expect(svc.listBranches(owner, INST, '777')).rejects.toBeInstanceOf(NotFoundException);
      expect(app.listBranches).not.toHaveBeenCalled();
      // The lookup is scoped by org AND installation row AND repo id, all bound parameters.
      const q = m.calls.find((c) => c.sql.includes('FROM github_repos'))!;
      expect(q.params).toEqual([ORG, INST, '777']);
      await expect(svc.listCommits(owner, INST, '777', '../../etc')).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.listBranches(owner, INST, 'abc')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('unlink of a foreign installation is 404 and members cannot unlink at all', async () => {
      const m = makeDb({ deleteRows: [] });
      const { svc } = makeService(m.db);
      await expect(svc.unlinkInstallation(owner, INST)).rejects.toBeInstanceOf(NotFoundException);
      await expect(svc.unlinkInstallation(member, INST)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(svc.unlinkInstallation(owner, 'not-a-uuid')).rejects.toBeInstanceOf(NotFoundException);
      // Every statement filters by org_id as well as relying on RLS.
      expect(m.calls.filter((c) => c.sql.startsWith('DELETE')).every((c) => c.params.includes(ORG))).toBe(true);
    });

    it('a suspended installation cannot be browsed', async () => {
      const m = makeDb({ installations: [{ id: INST, installation_id: '42', suspended: true }] });
      const app = { browseToken: jest.fn() };
      await expect(makeService(m.db, app).svc.listRepos(owner, INST)).rejects.toBeInstanceOf(ConflictException);
      expect(app.browseToken).not.toHaveBeenCalled();
    });
  });

  describe('repos and branches', () => {
    const installations = [{ id: INST, installation_id: '42', suspended: false }];

    it('listRepos caches the repos (bound arrays) and returns DTOs carrying OUR installation id', async () => {
      const app = {
        browseToken: jest.fn().mockResolvedValue({ token: 't' }),
        listRepos: jest.fn().mockResolvedValue({
          repos: [
            { id: 777, full_name: 'octo/repo', default_branch: 'main', private: true },
            { id: 778, full_name: '../evil', default_branch: 'main', private: false }, // filtered out
          ],
          truncated: false,
        }),
      };
      const m = makeDb({ installations });
      const out = await makeService(m.db, app).svc.listRepos(owner, INST);
      expect(out.repos).toEqual([{ id: '777', fullName: 'octo/repo', defaultBranch: 'main', private: true, installationId: INST }]);
      const upsert = m.calls.find((c) => c.sql.includes('INSERT INTO github_repos'))!;
      expect(upsert.params).toEqual([ORG, INST, ['777'], ['octo/repo'], ['main'], [true]]);
    });

    it('listBranches puts the default branch first and drops invalid names', async () => {
      const sha = 'a'.repeat(40);
      const app = {
        browseToken: jest.fn().mockResolvedValue({ token: 't' }),
        listBranches: jest.fn().mockResolvedValue({
          branches: [
            { name: 'zeta', sha },
            { name: 'main', sha },
            { name: '-bad', sha },
            { name: 'alpha', sha },
            { name: 'broken', sha: 'nothex' },
          ],
          truncated: false,
        }),
      };
      const repo = { id: 'r', github_repo_id: '777', full_name: 'octo/repo', default_branch: 'main', private: false };
      const out = await makeService(makeDb({ installations, repos: [repo] }).db, app).svc.listBranches(owner, INST, '777');
      expect(out.branches.map((b) => b.name)).toEqual(['main', 'alpha', 'zeta']);
    });

    it('listCommits keeps only the first line (max 200) of each message', async () => {
      const app = {
        browseToken: jest.fn().mockResolvedValue({ token: 't' }),
        listCommits: jest.fn().mockResolvedValue([
          { sha: 'b'.repeat(40), commit: { message: `${'x'.repeat(300)}\nsecret body`, author: { date: '2030-01-01T00:00:00Z' } } },
        ]),
      };
      const repo = { id: 'r', github_repo_id: '777', full_name: 'octo/repo', default_branch: 'main', private: false };
      const out = await makeService(makeDb({ installations, repos: [repo] }).db, app).svc.listCommits(owner, INST, '777', 'main');
      expect(out.commits[0]!.message).toHaveLength(200);
      expect(out.commits[0]!.message).not.toContain('secret body');
    });

    it('maps GitHub failures to a plain 4xx with a stable code (never GitHub text)', async () => {
      const app = { browseToken: jest.fn().mockRejectedValue(new GithubApiError(403, 'create installation token')) };
      const err = await makeService(makeDb({ installations }).db, app).svc.listRepos(owner, INST).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as ConflictException).getResponse()).toMatchObject({ code: 'github_access_denied' });
    });
  });

  describe('project from GitHub', () => {
    it('creates a github project linked to the repo row, only after the branch resolves, with an audit row', async () => {
      const installations = [{ id: INST, installation_id: '42', suspended: false }];
      const repo = { id: 'repo-row', github_repo_id: '777', full_name: 'octo/repo', default_branch: 'main', private: false };
      const app = { browseToken: jest.fn().mockResolvedValue({ token: 't' }), resolveBranchSha: jest.fn().mockResolvedValue('a'.repeat(40)) };
      const m = makeDb({ installations, repos: [repo] });
      (m.db.withTenant as jest.Mock).mockImplementation(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) =>
        fn({
          query: async (sql: string, params: unknown[] = []) => {
            m.calls.push({ sql, params });
            if (sql.includes('FROM github_installations WHERE id = $1')) return { rows: installations };
            if (sql.includes('FROM github_repos')) return { rows: [repo] };
            if (sql.includes('INSERT INTO projects')) return { rows: [{ id: 'p1', created_at: new Date('2030-01-01T00:00:00Z') }] };
            return { rows: [] };
          },
        }),
      );
      const dto = await makeService(m.db, app).svc.createProjectFromGithub(owner, { installationId: INST, repoId: '777', branch: 'main' });
      expect(dto).toMatchObject({ id: 'p1', name: 'octo/repo', sourceType: 'github', latestUpload: null, snapshot: null });
      const ins = m.calls.find((c) => c.sql.includes('INSERT INTO projects'))!;
      expect(ins.params).toEqual([ORG, 'octo/repo', USER, 'repo-row', 'main']);
      expect(m.calls.some((c) => c.sql.includes('INSERT INTO audit_log'))).toBe(true);
    });

    it('404 when the branch does not exist and nothing is inserted', async () => {
      const installations = [{ id: INST, installation_id: '42', suspended: false }];
      const repo = { id: 'repo-row', github_repo_id: '777', full_name: 'octo/repo', default_branch: 'main', private: false };
      const app = { browseToken: jest.fn().mockResolvedValue({ token: 't' }), resolveBranchSha: jest.fn().mockRejectedValue(new GithubApiError(404, 'resolve branch')) };
      const m = makeDb({ installations, repos: [repo] });
      await expect(
        makeService(m.db, app).svc.createProjectFromGithub(owner, { installationId: INST, repoId: '777', branch: 'nope' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(m.calls.some((c) => c.sql.includes('INSERT INTO projects'))).toBe(false);
    });
  });
});
