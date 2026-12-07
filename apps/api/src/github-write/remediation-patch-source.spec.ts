import type { PoolClient } from 'pg';
import { buildPatchFiles, mapVerification, RemediationPatchSource, RemediationStateSink } from './remediation-patch-source';

// Written, not run (build-only phase). Fakes only: no database, no network.
const ORG = '11111111-1111-4111-8111-111111111111';
const PATCH = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SHA = 'c'.repeat(40);
const FP = 'f'.repeat(64);

const DIFF = ['--- a/src/a.js', '+++ b/src/a.js', '@@ -1,2 +1,2 @@', ' const a = 1;', '-const b = 2;', '+const b = 3;', ''].join('\n');

describe('buildPatchFiles', () => {
  it('returns post-diff content as upserts', async () => {
    const files = await buildPatchFiles(DIFF, async () => 'const a = 1;\nconst b = 2;\n');
    expect(files).toEqual([{ path: 'src/a.js', action: 'upsert', content: 'const a = 1;\nconst b = 3;\n' }]);
  });
  it('throws when the base does not match (never a mangled file)', async () => {
    await expect(buildPatchFiles(DIFF, async () => 'different\ncontent\n')).rejects.toThrow();
  });
});

describe('mapVerification', () => {
  it('never claims more than the recorded outcome', () => {
    expect(mapVerification(null, null).status).toBe('not_run');
    expect(mapVerification('error', null).status).toBe('not_run');
    expect(mapVerification('finding_remains', 'passed').status).toBe('not_verified');
    expect(mapVerification('fix_applied', 'unavailable').status).toBe('not_verified');
    expect(mapVerification('verified', 'passed').status).toBe('verified');
  });
});

function fakeClient(state: string, commit: string | null): { client: PoolClient; calls: string[] } {
  const calls: string[] = [];
  const query = jest.fn(async (sql: string) => {
    calls.push(sql);
    if (sql.includes('FROM remediation_patches'))
      return {
        rows: [
          {
            id: PATCH,
            project_id: 'p',
            finding_id: 'f',
            snapshot_id: 's',
            origin: 'template',
            state,
            diff: DIFF,
            rationale: 'why',
            requires_extra_path_ack: false,
          },
        ],
      };
    if (sql.includes('FROM findings')) return { rows: [{ rule_id: 'secrets.x', file_path: 'src/a.js', line: 2, fingerprint: FP }] };
    if (sql.includes('FROM snapshots')) return { rows: [{ commit_sha: commit }] };
    if (sql.includes('remediation_approvals')) return { rows: [{ approved_by: 'u', created_at: new Date('2026-01-01T00:00:00Z') }] };
    if (sql.includes('auth_get_user_public')) return { rows: [{ email: 'jane@example.com' }] };
    if (sql.includes('remediation_verifications')) return { rows: [] };
    return { rows: [] };
  });
  return { client: { query } as unknown as PoolClient, calls };
}

describe('RemediationPatchSource.load', () => {
  const files = { readFiles: async () => new Map([['src/a.js', 'const a = 1;\nconst b = 2;\n']]) };
  it('returns null for an unknown patch', async () => {
    const client = { query: async () => ({ rows: [] }) } as unknown as PoolClient;
    expect(await new RemediationPatchSource(files).load(client, ORG, PATCH)).toBeNull();
  });
  it('maps an approved patch and keeps the email domain out of the approver name', async () => {
    const { client } = fakeClient('approved', SHA);
    const p = await new RemediationPatchSource(files).load(client, ORG, PATCH);
    expect(p?.status).toBe('approved');
    expect(p?.baseCommitSha).toBe(SHA);
    expect(p?.approval?.displayName).toBe('jane');
    expect(p?.files[0]!.content).toContain('const b = 3;');
    expect(p?.evidence[0]!.snippetHash).toBe(FP);
    expect(p?.verification.status).toBe('not_run');
  });
  it('returns real status and no files for a non-approved patch; invalid sha for upload snapshots', async () => {
    const { client } = fakeClient('proposed', null);
    const p = await new RemediationPatchSource(files).load(client, ORG, PATCH);
    expect(p?.status).toBe('proposed');
    expect(p?.files).toEqual([]);
    expect(p?.baseCommitSha).toBe('');
  });
});

describe('RemediationStateSink', () => {
  it('records a merge as awaiting re-scan and only inserts events', async () => {
    const { client, calls } = fakeClient('approved', SHA);
    await new RemediationStateSink().onPrOutcome(client, { orgId: ORG, patchId: PATCH, findingIds: ['f'], outcome: 'merged', mergeCommitSha: SHA });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('INSERT INTO remediation_events');
    expect(calls[0]).not.toMatch(/UPDATE|findings/i);
    const args = (client.query as jest.Mock).mock.calls[0][1] as unknown[];
    expect(args[2]).toBe('pr_merged_awaiting_rescan');
  });
});
