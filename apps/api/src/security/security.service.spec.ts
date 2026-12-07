import { NotFoundException } from '@nestjs/common';
import { MASK_FIXED } from '@audit/shared';
import { SecurityService } from './security.service';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PID = '33333333-3333-4333-8333-333333333333';
const AID = '55555555-5555-4555-8555-555555555555';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

const projectRow = (over: Record<string, unknown> = {}) => ({
  project_id: PID,
  project_name: 'Demo',
  audit_id: AID,
  audit_finished_at: new Date('2026-01-02T00:00:00Z'),
  module_status: 'completed',
  reason_code: null,
  reason: null,
  ...over,
});

const findingRow = (over: Record<string, unknown> = {}) => ({
  id: '66666666-6666-4666-8666-666666666666',
  audit_id: AID,
  module_id: '06',
  rule_id: 'github-pat',
  title: 'GitHub token in file',
  severity: 'high',
  confidence: 'likely',
  file_path: 'src/x.ts',
  line: 1,
  evidence_masked: 'ghp_' + MASK_FIXED,
  cwe: [],
  created_at: new Date('2026-01-01T00:00:00Z'),
  ...over,
});

function setup(
  projects: unknown[],
  findings: unknown[],
  counts?: { audit_id: string; severity: string; n: number }[],
  historyCounts: { audit_id: string; n: number }[] = [],
) {
  // Count rows default to the findings given; pass `counts` to simulate more rows in the DB than the capped list.
  const derived = new Map<string, number>();
  for (const f of findings as { audit_id: string; severity: string }[]) {
    const k = f.audit_id + '|' + f.severity;
    derived.set(k, (derived.get(k) ?? 0) + 1);
  }
  const countRows =
    counts ??
    [...derived].map(([k, n]) => ({ audit_id: k.split('|')[0]!, severity: k.split('|')[1]!, n }));
  const query = jest.fn(async (sql: string, _p?: unknown[]) => {
    if (sql.includes('FROM projects p')) return { rows: projects };
    if (sql.includes('rule_id LIKE')) return { rows: historyCounts };
    if (sql.includes('count(*)')) return { rows: countRows };
    if (sql.includes('FROM audit_findings')) return { rows: findings };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new SecurityService({ withTenant } as never), query, withTenant };
}

describe('SecurityService.secrets', () => {
  it('no audit yet: both checks not_assessed with no_audit_yet, findings not queried', async () => {
    const m = setup([projectRow({ audit_id: null, audit_finished_at: null, module_status: null })], []);
    const res = await m.svc.secrets(user);
    const p = res.projects[0]!;
    expect(p.auditId).toBeNull();
    expect(p.checks.map((c) => [c.outcome, c.reasonCode])).toEqual([
      ['not_assessed', 'no_audit_yet'],
      ['not_assessed', 'no_audit_yet'],
    ]);
    expect(m.query.mock.calls.some((c) => String(c[0]).includes('audit_findings'))).toBe(false);
  });

  it('zero findings: files passed, git history stays not_assessed', async () => {
    const m = setup([projectRow()], []);
    const p = (await m.svc.secrets(user)).projects[0]!;
    expect(p.checks[0]).toMatchObject({ checkId: 'secrets_in_files', outcome: 'passed' });
    expect(p.checks[1]).toMatchObject({
      checkId: 'secrets_in_git_history',
      outcome: 'not_assessed',
      reasonCode: 'no_git_history_in_upload',
    });
    expect(p.summary.total).toBe(0);
  });

  it('findings: files failed and summary counted', async () => {
    const m = setup([projectRow()], [findingRow(), findingRow({ id: '77777777-7777-4777-8777-777777777777', severity: 'low' })]);
    const p = (await m.svc.secrets(user)).projects[0]!;
    expect(p.checks[0]!.outcome).toBe('failed');
    expect(p.summary).toMatchObject({ total: 2, bySeverity: { high: 1, low: 1 } });
    expect(p.findings[0]!.severity).toBe('high');
  });

  it('replaces violating evidence with the fixed mask', async () => {
    const fake = 'FAKE-NOT-A-REAL-SECRET-VALUE-0123456789';
    const m = setup([projectRow()], [findingRow({ evidence_masked: fake })]);
    const res = await m.svc.secrets(user);
    expect(res.projects[0]!.findings[0]!.evidenceMasked).toBe(MASK_FIXED);
    expect(JSON.stringify(res)).not.toContain(fake);
  });

  it('always reads through withTenant with the caller identity and bound parameters', async () => {
    const m = setup([projectRow()], []);
    await m.svc.secrets(user, PID);
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
    expect(m.query.mock.calls[0]![1]![0]).toBe(PID);
    expect(String(m.query.mock.calls[0]![0])).not.toContain(PID);
  });

  it('404 when a specific project is not visible', async () => {
    const m = setup([], []);
    await expect(m.svc.secrets(user, PID)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('SecurityService.secrets: outcome and totals come from per-audit COUNT, not the capped list', () => {
  const PID2 = '33333333-3333-4333-8333-333333333399';
  const AID2 = '55555555-5555-4555-8555-555555555599';

  it('a project with only low findings is failed while another project exceeds the list cap', async () => {
    const big = Array.from({ length: 5000 }, (_, i) =>
      findingRow({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, audit_id: AID2, severity: 'high', line: i }),
    );
    // The capped list is filled by the other project; project A's one low finding is NOT in the list.
    const m = setup(
      [projectRow(), projectRow({ project_id: PID2, project_name: 'Big', audit_id: AID2 })],
      big,
      [
        { audit_id: AID, severity: 'low', n: 1 },
        { audit_id: AID2, severity: 'high', n: 6000 },
      ],
    );
    const res = await m.svc.secrets(user);
    const a = res.projects.find((p) => p.projectId === PID)!;
    const b = res.projects.find((p) => p.projectId === PID2)!;
    expect(a.checks[0]!.outcome).toBe('failed');
    expect(a.summary).toMatchObject({ total: 1, bySeverity: { low: 1 } });
    expect(a.findings).toHaveLength(0);
    expect(b.checks[0]!.outcome).toBe('failed');
    expect(b.summary.total).toBe(6000);
    expect(b.findings).toHaveLength(5000);
  });

  it('uses a grouped count query and a per-audit capped list', async () => {
    const m = setup([projectRow()], []);
    await m.svc.secrets(user);
    const sqls = m.query.mock.calls.map((c) => String(c[0]));
    const count = sqls.find((s) => s.includes('count(*)'))!;
    expect(count).toContain('GROUP BY f.audit_id, f.severity');
    const list = sqls.find((s) => s.includes('row_number()'))!;
    expect(list).toContain('PARTITION BY f.audit_id');
    expect(list).toContain('rn <= 5000');
  });

  it('zero rows in the count query still means passed', async () => {
    const m = setup([projectRow()], [], []);
    const p = (await m.svc.secrets(user)).projects[0]!;
    expect(p.checks[0]!.outcome).toBe('passed');
    expect(p.summary.total).toBe(0);
  });
});

describe('SecurityService.secrets: secrets_in_git_history (Phase 2)', () => {
  const histRow = (over: Record<string, unknown> = {}) =>
    projectRow({
      source_type: 'github',
      has_history_bundle: true,
      result_summary: { gitHistoryAssessed: true, gitHistoryStatus: 'assessed' },
      ...over,
    });
  const histFinding = findingRow({ id: '88888888-8888-4888-8888-888888888888', rule_id: 'hist-github-pat' });

  it('no bundle on the snapshot: stays not_assessed even if a summary claims it was assessed', async () => {
    const m = setup([histRow({ has_history_bundle: false })], []);
    const p = (await m.svc.secrets(user)).projects[0]!;
    expect(p.checks[1]).toMatchObject({ outcome: 'not_assessed', reasonCode: 'no_git_history_in_upload' });
  });

  it('bundle + assessed scan + no history findings: passed', async () => {
    const m = setup([histRow()], []);
    const p = (await m.svc.secrets(user)).projects[0]!;
    expect(p.checks[1]).toMatchObject({ checkId: 'secrets_in_git_history', outcome: 'passed' });
  });

  it('history findings fail the history check but NOT the files check', async () => {
    const m = setup([histRow()], [histFinding], undefined, [{ audit_id: AID, n: 1 }]);
    const p = (await m.svc.secrets(user)).projects[0]!;
    expect(p.checks[0]).toMatchObject({ checkId: 'secrets_in_files', outcome: 'passed' });
    expect(p.checks[1]).toMatchObject({ checkId: 'secrets_in_git_history', outcome: 'failed' });
    expect(p.summary.total).toBe(1); // listed and counted for the user, split only for the checks
  });

  it('file findings still fail the files check when history findings exist too', async () => {
    const m = setup([histRow()], [findingRow(), histFinding], undefined, [{ audit_id: AID, n: 1 }]);
    const p = (await m.svc.secrets(user)).projects[0]!;
    expect(p.checks[0]!.outcome).toBe('failed');
    expect(p.checks[1]!.outcome).toBe('failed');
  });

  it('a history scan that broke is error, a truncated history is passed with the scope in the reason', async () => {
    const broke = setup([histRow({ result_summary: { gitHistoryAssessed: false, gitHistoryStatus: 'failed' } })], []);
    expect((await broke.svc.secrets(user)).projects[0]!.checks[1]).toMatchObject({ outcome: 'error', reasonCode: 'scanner_error' });
    const trunc = setup(
      [histRow({ result_summary: { gitHistoryAssessed: true, gitHistoryStatus: 'assessed', gitHistoryTruncated: true } })],
      [],
    );
    const c = (await trunc.svc.secrets(user)).projects[0]!.checks[1]!;
    expect(c.outcome).toBe('passed');
    expect(c.reason).toMatch(/most recent commits/);
  });

  it('a GitHub project without history gets the GitHub wording, not the ZIP text', async () => {
    const m = setup([histRow({ has_history_bundle: false })], []);
    const c = (await m.svc.secrets(user)).projects[0]!.checks[1]!;
    expect(c.reasonCode).toBe('no_git_history_in_upload');
    expect(c.reason).not.toMatch(/ZIP uploads/);
  });

  it('history counts are read with bound parameters, never concatenated', async () => {
    const m = setup([histRow()], []);
    await m.svc.secrets(user);
    const call = m.query.mock.calls.find((c) => String(c[0]).includes('rule_id LIKE'))!;
    expect(call[1]).toEqual(['06', [AID], 'hist-%']);
  });
});
