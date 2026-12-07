import { GithubApiError } from '../github/github-app.client';
import type { AuthUser } from '../auth';
import type { ApprovedPatch } from './approved-patch.port';
import { GithubWriteDeliveryService, reasonCode, toPrDto } from './github-write-delivery.service';
import type { PrRow } from './github-write-delivery.service';
import { GithubWriteRefusal } from './write-guards';

// Written, not run (build-only phase). Fakes only: no database, no network, no real token.
const ORG = '11111111-1111-4111-8111-111111111111';
const APPROVER = '55555555-5555-4555-8555-555555555555';
const OWNER = '66666666-6666-4666-8666-666666666666';
const OTHER = '77777777-7777-4777-8777-777777777777';
const PATCH_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const FINDING = '22222222-2222-4222-8222-222222222222';
const REPO_ROW = '88888888-8888-4888-8888-888888888888';
const INST_ROW = '99999999-9999-4999-8999-999999999999';
const BASE_SHA = 'c'.repeat(40);
const HEAD_SHA = 'd'.repeat(40);
const FAKE_TOKEN = 'ghs_FAKE_TOKEN_FOR_TESTS_ONLY_0123456789';
const BRANCH = 'audit/fix-aaaaaaaabbbb';

const owner: AuthUser = { userId: OWNER, orgId: ORG, role: 'owner', sessionId: 's' };
const member = (userId: string): AuthUser => ({ userId, orgId: ORG, role: 'member', sessionId: 's' });

const savedEnv = { ...process.env };
beforeAll(() => {
  process.env.GITHUB_APP_ID = '12345';
  process.env.GITHUB_APP_SLUG = 'test-app';
  process.env.GITHUB_APP_PRIVATE_KEY = 'fake-key-not-parsed-in-this-spec';
  process.env.GITHUB_WEBHOOK_SECRET = 'test-only-fake-webhook-secret-0123456789-XXXX';
  process.env.GITHUB_STATE_SECRET = 'test-only-fake-state-secret-0123456789-XXXXXX';
});
afterAll(() => {
  process.env = savedEnv;
});
beforeEach(() => {
  process.env.FEATURE_REMEDIATION_WRITE_ENABLED = 'true';
});

const patch = (over: Partial<ApprovedPatch> = {}): ApprovedPatch => ({
  patchId: PATCH_ID,
  projectId: PROJECT,
  findingIds: [FINDING],
  status: 'approved',
  origin: 'ai',
  baseCommitSha: BASE_SHA,
  files: [{ path: 'src/a.ts', action: 'upsert', content: 'export const a = 1;\n' }],
  touchesCiPaths: false,
  approval: { userId: APPROVER, displayName: 'Asha Rao', approvedAt: '2026-12-01T10:00:00.000Z' },
  rationale: null,
  findings: [{ findingId: FINDING, ruleId: 'sql.injection' }],
  evidence: [{ file: 'src/db.ts', startLine: 1, endLine: 2, snippetHash: 'abcdef01' }],
  verification: { status: 'not_run', summary: null },
  ...over,
});

const prRow = (over: Partial<PrRow> = {}): PrRow => ({
  id: 'abababab-abab-4bab-8bab-abababababab',
  patch_id: PATCH_ID,
  project_id: PROJECT,
  finding_ids: [FINDING],
  repo_row_id: REPO_ROW,
  full_name: 'octo/demo',
  base_branch: 'main',
  base_commit_sha: BASE_SHA,
  head_branch: BRANCH,
  head_commit_sha: null,
  pr_number: null,
  patch_origin: 'ai',
  approved_by_user_id: APPROVER,
  approved_at: new Date('2026-12-01T10:00:00Z'),
  current_status: 'creating_branch',
  status_changed_at: new Date(),
  created_at: new Date(),
  ...over,
});

interface World {
  row: PrRow | null;
  history: { status: string; reason: string | null }[];
  audits: unknown[][];
  statements: string[];
}

function makeService(opts: { patch?: ApprovedPatch | null; row?: PrRow | null; githubRepoId?: string; optIn?: 'ok' | 'not_opted_in' } = {}) {
  const world: World = { row: opts.row === undefined ? null : opts.row, history: [], audits: [], statements: [] };
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      world.statements.push(sql);
      if (sql.includes('FROM projects p')) {
        return { rows: [{ repo_row_id: REPO_ROW, github_repo_id: opts.githubRepoId ?? '777', full_name: 'octo/demo', installation_row_id: INST_ROW }] };
      }
      if (sql.includes('INSERT INTO remediation_prs')) {
        if (world.row) return { rows: [] };
        world.row = prRow({ finding_ids: params[3] as string[], base_branch: params[6] as string, head_branch: params[8] as string });
        return { rows: [{ id: world.row.id }] };
      }
      if (sql.includes('INSERT INTO remediation_pr_status_history')) {
        world.history.push({ status: params[2] as string, reason: params[3] as string | null });
        if (world.row) world.row.current_status = params[2] as PrRow['current_status'];
        return { rows: [] };
      }
      if (sql.includes('SET head_commit_sha')) {
        if (world.row && !world.row.head_commit_sha) world.row.head_commit_sha = params[2] as string;
        return { rows: [] };
      }
      if (sql.includes('SET pr_number')) {
        if (world.row && !world.row.pr_number) world.row.pr_number = params[2] as number;
        return { rows: [] };
      }
      if (sql.includes('FROM remediation_prs p')) return { rows: world.row ? [world.row] : [] };
      if (sql.includes('FROM remediation_pr_status_history')) {
        return { rows: world.history.map((h) => ({ status: h.status, reason: h.reason, created_at: new Date() })) };
      }
      if (sql.includes('INSERT INTO audit_log')) {
        world.audits.push(params);
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  const db = {
    withTenant: jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn(client)),
    withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn(client)),
  };
  const optin = {
    assertOptedIn: jest.fn(async () => {
      if (opts.optIn === 'not_opted_in') throw new GithubWriteRefusal('not_opted_in');
      return { githubInstallationId: '4242' };
    }),
    assertLiveWrite: jest.fn(async () => undefined),
  };
  const gh = {
    mintWriteToken: jest.fn(async () => FAKE_TOKEN),
    getRepo: jest.fn(async () => ({ id: 777, defaultBranch: 'main' })),
    getCommitTree: jest.fn(async () => 'e'.repeat(40)),
    createBlob: jest.fn(async () => 'f'.repeat(40)),
    createTree: jest.fn(async () => '1'.repeat(40)),
    createCommit: jest.fn(async () => HEAD_SHA),
    createBranch: jest.fn(async () => undefined),
    createPullRequest: jest.fn(async () => ({ number: 12, headSha: HEAD_SHA })),
  };
  const patches = { load: jest.fn(async () => (opts.patch === undefined ? patch() : opts.patch)) };
  const sink = { onDelivery: jest.fn(async () => undefined), onPrOutcome: jest.fn(async () => undefined) };
  const svc = new GithubWriteDeliveryService(db as never, optin as never, gh as never, patches as never, sink as never);
  return { svc, world, db, optin, gh, patches, sink };
}

const noWrites = (gh: ReturnType<typeof makeService>['gh']): void => {
  for (const fn of Object.values(gh)) expect(fn).not.toHaveBeenCalled();
};

describe('invariant 1: no write when FEATURE_REMEDIATION_WRITE_ENABLED is off', () => {
  it.each([undefined, 'false', '1', 'TRUE'])('flag=%s: refused before any query or GitHub call', async (v) => {
    if (v === undefined) delete process.env.FEATURE_REMEDIATION_WRITE_ENABLED;
    else process.env.FEATURE_REMEDIATION_WRITE_ENABLED = v;
    const t = makeService();
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'feature_disabled' });
    expect(t.db.withTenant).not.toHaveBeenCalled();
    expect(t.patches.load).not.toHaveBeenCalled();
    noWrites(t.gh);
  });
});

describe('invariant 2: no write without an approved patch', () => {
  it.each(['draft', 'rejected', 'superseded'])('status %s is refused and nothing is recorded or sent', async (status) => {
    const t = makeService({ patch: patch({ status }) });
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'patch_not_approved' });
    noWrites(t.gh);
    expect(t.world.row).toBeNull();
    expect(t.optin.assertOptedIn).not.toHaveBeenCalled();
  });
  it('an approved status without a recorded approval is refused', async () => {
    const t = makeService({ patch: patch({ approval: null }) });
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'patch_not_approved' });
    noWrites(t.gh);
  });
  it('a missing patch is a refusal, and a non-uuid id never reaches the database', async () => {
    const t = makeService({ patch: null });
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'patch_not_found' });
    await expect(t.svc.deliver(owner, 'not-a-uuid', {})).rejects.toMatchObject({ code: 'patch_not_found' });
    noWrites(t.gh);
  });
});

describe('opt-in, role, project and path gates', () => {
  it('refuses when the org has not opted in (no GitHub call)', async () => {
    const t = makeService({ optIn: 'not_opted_in' });
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'not_opted_in' });
    noWrites(t.gh);
    expect(t.optin.assertLiveWrite).not.toHaveBeenCalled();
  });
  it('a member who did not approve the patch is refused; the approver and an owner are allowed', async () => {
    const denied = makeService();
    await expect(denied.svc.deliver(member(OTHER), PATCH_ID, {})).rejects.toMatchObject({ code: 'forbidden_role' });
    noWrites(denied.gh);
    await expect(makeService().svc.deliver(member(APPROVER), PATCH_ID, {})).resolves.toMatchObject({ status: 'pr_open' });
    await expect(makeService().svc.deliver(owner, PATCH_ID, {})).resolves.toMatchObject({ status: 'pr_open' });
  });
  it('CI/key paths need the explicit confirmation flag', async () => {
    const files = [{ path: '.github/workflows/ci.yml', action: 'upsert' as const, content: 'on: push\n' }];
    const t = makeService({ patch: patch({ files }) });
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'ci_paths_need_confirmation' });
    noWrites(t.gh);
    await expect(makeService({ patch: patch({ files }) }).svc.deliver(owner, PATCH_ID, { confirmCiPaths: true })).resolves.toMatchObject({ status: 'pr_open' });
  });
  it('a traversal path is refused even with the confirmation', async () => {
    const t = makeService({ patch: patch({ files: [{ path: '../../etc/passwd', action: 'upsert', content: 'x' }] }) });
    await expect(t.svc.deliver(owner, PATCH_ID, { confirmCiPaths: true })).rejects.toMatchObject({ code: 'path_not_allowed' });
    noWrites(t.gh);
  });
  it('refuses a repository that is not the project repository (token minted for another id)', async () => {
    const t = makeService({ githubRepoId: '999' });
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'not_a_github_project' });
    expect(t.gh.createBlob).not.toHaveBeenCalled();
    expect(t.gh.createBranch).not.toHaveBeenCalled();
    expect(t.world.row).toBeNull();
  });
});

describe('happy path', () => {
  it('commits only the approved patch on a new audit/fix branch from the audited commit, then opens the PR', async () => {
    const t = makeService();
    const dto = await t.svc.deliver(owner, PATCH_ID, {});

    // one-repo token (invariant 5): minted for GitHub repo id 777 of installation 4242
    expect(t.gh.mintWriteToken).toHaveBeenCalledWith('4242', 777);
    // the commit is built on the AUDITED commit, not the head of the default branch
    expect(t.gh.getCommitTree).toHaveBeenCalledWith(FAKE_TOKEN, 'octo/demo', BASE_SHA);
    expect(t.gh.createBlob).toHaveBeenCalledTimes(1);
    expect(t.gh.createBlob).toHaveBeenCalledWith(FAKE_TOKEN, 'octo/demo', 'export const a = 1;\n');
    expect(t.gh.createCommit).toHaveBeenCalledWith(FAKE_TOKEN, 'octo/demo', expect.stringContaining('AI-generated patch, human approved by Asha Rao'), '1'.repeat(40), BASE_SHA);
    // new branch only, named from the patch id, never main
    expect(t.gh.createBranch).toHaveBeenCalledWith(FAKE_TOKEN, 'octo/demo', BRANCH, HEAD_SHA, { defaultBranch: 'main' });
    const pr = (t.gh.createPullRequest.mock.calls[0] as unknown as unknown[])[2] as { head: string; base: string; body: string; title: string };
    expect(pr.head).toBe(BRANCH);
    expect(pr.base).toBe('main');
    expect(pr.body).toContain('AI-generated patch, human approved by Asha Rao');
    expect(pr.body).toContain(FINDING);

    expect(t.world.history.map((h) => h.status)).toEqual(['creating_branch', 'branch_created', 'pr_open']);
    expect(dto).toMatchObject({ status: 'pr_open', prNumber: 12, headBranch: BRANCH, headCommitSha: HEAD_SHA, baseBranch: 'main' });
    expect(dto.prUrl).toBe('https://github.com/octo/demo/pull/12');
    expect(t.sink.onDelivery).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'pr_open', prNumber: 12 }));
  });
  it('a delete action becomes a tree entry with a null sha and no blob', async () => {
    const t = makeService({ patch: patch({ files: [{ path: 'src/old.ts', action: 'delete' }] }) });
    await t.svc.deliver(owner, PATCH_ID, {});
    expect(t.gh.createBlob).not.toHaveBeenCalled();
    expect((t.gh.createTree.mock.calls[0] as unknown as unknown[])[3]).toEqual([{ path: 'src/old.ts', mode: '100644', sha: null }]);
  });
  it('never records or audits the token or the file content (invariant 6)', async () => {
    const t = makeService();
    await t.svc.deliver(owner, PATCH_ID, {});
    const all = JSON.stringify([t.world.audits, t.world.history, t.world.statements]);
    expect(all).not.toContain(FAKE_TOKEN);
    expect(all).not.toContain('export const a');
  });
});

describe('invariant 3 at service level: the default branch can never be the head', () => {
  it('refuses when the repo default branch is named like the fix branch (nothing is created or recorded)', async () => {
    const t = makeService();
    t.gh.getRepo.mockResolvedValueOnce({ id: 777, defaultBranch: BRANCH });
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'branch_not_allowed' });
    expect(t.gh.createBranch).not.toHaveBeenCalled();
    expect(t.gh.createBlob).not.toHaveBeenCalled();
    expect(t.world.row).toBeNull();
  });
  it('the only ref ever passed to createBranch matches audit/fix-<12 hex>', async () => {
    const t = makeService();
    await t.svc.deliver(owner, PATCH_ID, {});
    for (const call of t.gh.createBranch.mock.calls) expect((call as unknown as unknown[])[2]).toMatch(/^audit\/fix-[0-9a-f]{12}$/);
  });
});

describe('idempotence, retry and failure', () => {
  it('a delivery that already opened a PR returns the record with no GitHub call', async () => {
    const t = makeService({ row: prRow({ current_status: 'pr_open', head_commit_sha: HEAD_SHA, pr_number: 12 }) });
    const dto = await t.svc.deliver(owner, PATCH_ID, {});
    expect(dto.prNumber).toBe(12);
    noWrites(t.gh);
  });
  it('a delivery in progress (fresh claim) is refused instead of racing', async () => {
    const t = makeService({ row: prRow({ current_status: 'creating_branch', status_changed_at: new Date() }) });
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'already_in_progress' });
    expect(t.gh.createBranch).not.toHaveBeenCalled();
  });
  it('a stale claim is retaken', async () => {
    const t = makeService({ row: prRow({ current_status: 'creating_branch', status_changed_at: new Date(Date.now() - 3_600_000) }) });
    await expect(t.svc.deliver(owner, PATCH_ID, {})).resolves.toMatchObject({ status: 'pr_open' });
    expect(t.world.history[0]).toEqual({ status: 'creating_branch', reason: 'stale_retake' });
  });
  it('resumes a branch that exists but has no PR without creating another commit or branch', async () => {
    const t = makeService({ row: prRow({ current_status: 'branch_created', head_commit_sha: HEAD_SHA }) });
    await expect(t.svc.deliver(owner, PATCH_ID, {})).resolves.toMatchObject({ status: 'pr_open', prNumber: 12 });
    expect(t.gh.createBlob).not.toHaveBeenCalled();
    expect(t.gh.createCommit).not.toHaveBeenCalled();
    expect(t.gh.createBranch).not.toHaveBeenCalled();
    expect(t.world.history.map((h) => h.status)).toEqual(['creating_branch', 'branch_created', 'pr_open']);
  });
  it('a GitHub failure after the claim records failed with a fixed reason code and the caller sees a 4xx, not a 500', async () => {
    const t = makeService();
    t.gh.createPullRequest.mockRejectedValueOnce(new GithubApiError(422, 'create pull request'));
    const err = await t.svc.deliver(owner, PATCH_ID, {}).catch((e: unknown) => e);
    expect((err as { getStatus?: () => number }).getStatus?.()).toBeLessThan(500);
    expect(t.world.history.map((h) => h.status)).toEqual(['creating_branch', 'branch_created', 'failed']);
    expect(t.world.history.at(-1)!.reason).toBe('github_422');
    expect(t.sink.onDelivery).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'failed' }));
  });
  it('a branch that already exists on GitHub is never overwritten: it is recorded as failed', async () => {
    const t = makeService();
    t.gh.createBranch.mockRejectedValueOnce(new GithubWriteRefusal('branch_already_exists'));
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'branch_already_exists' });
    expect(t.gh.createPullRequest).not.toHaveBeenCalled();
    expect(t.world.history.at(-1)).toEqual({ status: 'failed', reason: 'branch_already_exists' });
  });
  it('GitHub refusing the token (403) before the claim is a permission refusal and records nothing', async () => {
    const t = makeService();
    t.gh.mintWriteToken.mockRejectedValueOnce(new GithubApiError(403, 'create write token'));
    await expect(t.svc.deliver(owner, PATCH_ID, {})).rejects.toMatchObject({ code: 'github_permission_missing' });
    expect(t.world.row).toBeNull();
  });
});

describe('pure helpers', () => {
  it('reasonCode never carries message text', () => {
    expect(reasonCode(new GithubApiError(500, 'x'))).toBe('github_500');
    expect(reasonCode(new GithubApiError(0, 'x'))).toBe('github_network');
    expect(reasonCode(new GithubWriteRefusal('path_not_allowed'))).toBe('path_not_allowed');
    expect(reasonCode(new Error(`leaks ${FAKE_TOKEN}`))).toBe('internal_error');
  });
  it('toPrDto builds the PR url only for github.com and labels merged without saying fixed', () => {
    const row = prRow({ current_status: 'merged', pr_number: 5, head_commit_sha: HEAD_SHA });
    expect(toPrDto(row, [], 'https://api.github.com').prUrl).toBe('https://github.com/octo/demo/pull/5');
    expect(toPrDto(row, [], 'https://ghe.example.com/api/v3').prUrl).toBeNull();
    const label = toPrDto(row, [], 'https://api.github.com').statusLabel.toLowerCase();
    expect(label).toContain('not verified');
    expect(label).not.toMatch(/fixed|resolved|secure/);
  });
});
