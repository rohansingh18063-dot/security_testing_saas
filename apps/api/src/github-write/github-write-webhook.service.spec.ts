import { GithubWriteWebhookService } from './github-write-webhook.service';

// Written, not run. Fakes only.
const ORG = '11111111-1111-4111-8111-111111111111';
const INST_ROW = '22222222-2222-4222-8222-222222222222';
const PR_ID = 'abababab-abab-4bab-8bab-abababababab';
const PATCH_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const FINDING = '33333333-3333-4333-8333-333333333333';
const BRANCH = 'audit/fix-aaaaaaaabbbb';
const MERGE_SHA = 'd'.repeat(40);

const payload = (over: Record<string, unknown> = {}, pr: Record<string, unknown> = {}) => ({
  action: 'closed',
  repository: { id: 777 },
  installation: { id: 4242 },
  pull_request: { number: 12, merged: true, merge_commit_sha: MERGE_SHA, head: { ref: BRANCH, repo: { id: 777 } }, ...pr },
  ...over,
});

function make(opts: { status?: string; orgs?: { org_id: string; installation_row_id: string }[]; found?: boolean } = {}) {
  const inserts: unknown[][] = [];
  const audits: unknown[][] = [];
  const lookups: unknown[][] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('github_webhook_find_org')) return { rows: opts.orgs ?? [{ org_id: ORG, installation_row_id: INST_ROW }] };
      if (sql.includes('FROM remediation_prs p')) {
        lookups.push(params);
        return { rows: opts.found === false ? [] : [{ id: PR_ID, patch_id: PATCH_ID, finding_ids: [FINDING], current_status: opts.status ?? 'pr_open' }] };
      }
      if (sql.includes('INSERT INTO remediation_pr_status_history')) {
        inserts.push(params);
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO audit_log')) audits.push(params);
      return { rows: [] };
    },
  };
  const db = {
    withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn(client)),
    withTenant: jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn(client)),
  };
  const sink = { onPrOutcome: jest.fn(async () => undefined), onDelivery: jest.fn(async () => undefined) };
  return { svc: new GithubWriteWebhookService(db as never, sink as never), inserts, audits, lookups, sink, db };
}

describe('GithubWriteWebhookService.handlePullRequest', () => {
  it('merged: appends a merged history row with the merge commit and tells 4b, which must not resolve any finding', async () => {
    const t = make();
    const out = await t.svc.handlePullRequest(payload(), 'delivery-1');
    expect(out.status).toBe('processed');
    expect(t.inserts).toHaveLength(1);
    // [org, pr, status, reason, delivery, mergeSha]
    expect(t.inserts[0]).toEqual([ORG, PR_ID, 'merged', null, 'delivery-1', MERGE_SHA]);
    expect(t.sink.onPrOutcome).toHaveBeenCalledWith(expect.anything(), { orgId: ORG, patchId: PATCH_ID, findingIds: [FINDING], outcome: 'merged', mergeCommitSha: MERGE_SHA });
    expect(t.audits).toHaveLength(1);
  });
  it('closed without merge records closed_unmerged and no merge sha', async () => {
    const t = make();
    await t.svc.handlePullRequest(payload({}, { merged: false, merge_commit_sha: null }), 'd2');
    expect(t.inserts[0]).toEqual([ORG, PR_ID, 'closed_unmerged', null, 'd2', null]);
    expect(t.sink.onPrOutcome).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ outcome: 'closed_unmerged', mergeCommitSha: null }));
  });
  it('reopened records pr_open', async () => {
    const t = make({ status: 'closed_unmerged' });
    await t.svc.handlePullRequest(payload({ action: 'reopened' }, { merged: false }), 'd3');
    expect(t.inserts[0]![2]).toBe('pr_open');
  });
  it('a missed reopen (closed_unmerged then merged) records an inferred reopen first, so the DB transition stays legal', async () => {
    const t = make({ status: 'closed_unmerged' });
    await t.svc.handlePullRequest(payload(), 'd4');
    expect(t.inserts.map((i) => [i[2], i[3]])).toEqual([
      ['pr_open', 'reopen_inferred'],
      ['merged', null],
    ]);
  });
  it('a redelivery that is already applied does nothing', async () => {
    const t = make({ status: 'merged' });
    const out = await t.svc.handlePullRequest(payload(), 'd5');
    expect(out.status).toBe('ignored');
    expect(t.inserts).toHaveLength(0);
    expect(t.sink.onPrOutcome).not.toHaveBeenCalled();
  });
  it('ignores PRs that are not ours: other branch names, forks, missing head repo, missing installation', async () => {
    for (const p of [
      payload({}, { head: { ref: 'main', repo: { id: 777 } } }),
      payload({}, { head: { ref: BRANCH, repo: { id: 999 } } }), // fork
      payload({}, { head: { ref: BRANCH, repo: null } }),
      payload({ installation: undefined }),
      payload({}, { head: { ref: 'audit/fix-AAAAAAAAAAAA', repo: { id: 777 } } }),
    ]) {
      const t = make();
      expect((await t.svc.handlePullRequest(p, 'dx')).status).toBe('ignored');
      expect(t.lookups).toHaveLength(0);
      expect(t.inserts).toHaveLength(0);
    }
  });
  it('ignores other actions and malformed payloads without touching the database', async () => {
    const t = make();
    for (const p of [payload({ action: 'opened' }), payload({ action: 'synchronize' }), payload({ action: 'labeled' }), { nonsense: true }, null, 'x']) {
      expect((await t.svc.handlePullRequest(p, 'dy')).status).toBe('ignored');
    }
    expect(t.db.withTenant).not.toHaveBeenCalled();
    expect(t.db.withoutTenant).not.toHaveBeenCalled();
  });
  it('an unknown PR number (not one of ours) changes nothing', async () => {
    const t = make({ found: false });
    expect((await t.svc.handlePullRequest(payload(), 'dz')).status).toBe('ignored');
    expect(t.inserts).toHaveLength(0);
  });
  it('looks the PR up by org, installation row, repo id, PR number and exact head branch', async () => {
    const t = make();
    await t.svc.handlePullRequest(payload(), 'dq');
    expect(t.lookups[0]).toEqual([ORG, INST_ROW, 777, 12, BRANCH]);
  });
  it('a malformed merge sha is dropped instead of stored', async () => {
    const t = make();
    await t.svc.handlePullRequest(payload({}, { merge_commit_sha: 'not-a-sha' }), 'dm');
    expect(t.inserts[0]![5]).toBeNull();
  });
  it('one org failing (e.g. an illegal transition rejected by the trigger) does not throw or block the others', async () => {
    const t = make({ orgs: [{ org_id: ORG, installation_row_id: INST_ROW }, { org_id: '44444444-4444-4444-8444-444444444444', installation_row_id: INST_ROW }] });
    t.db.withTenant.mockRejectedValueOnce(new Error('illegal status transition merged -> pr_open'));
    const out = await t.svc.handlePullRequest(payload(), 'df');
    expect(out).toEqual({ status: 'processed', detail: 'updated 1' });
  });
});
