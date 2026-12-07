import { NotFoundException } from '@nestjs/common';
import { SecurityModulesService } from './security-modules.service';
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
  module_id: '01',
  rule_id: 'js-xss',
  title: 'Possible XSS',
  severity: 'high',
  confidence: 'likely',
  file_path: 'src/x.ts',
  line: 4,
  evidence_masked: null,
  cwe: ['CWE-79'],
  created_at: new Date('2026-01-01T00:00:00Z'),
  ...over,
});

function setup(projects: unknown[], findings: unknown[], counts?: { audit_id: string; severity: string; n: number }[]) {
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
    if (sql.includes('count(*)')) return { rows: countRows };
    if (sql.includes('FROM audit_findings')) return { rows: findings };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new SecurityModulesService({ withTenant } as never), query, withTenant };
}

describe('SecurityModulesService.appsec', () => {
  it('no audit yet: check not_assessed with no_audit_yet, findings not queried', async () => {
    const m = setup([projectRow({ audit_id: null, audit_finished_at: null, module_status: null })], []);
    const res = await m.svc.appsec(user);
    expect(res.moduleId).toBe('01');
    const p = res.projects[0]!;
    expect(p.auditId).toBeNull();
    expect(p.checks).toHaveLength(1);
    expect(p.checks[0]).toMatchObject({ checkId: 'appsec_static_rules', outcome: 'not_assessed', reasonCode: 'no_audit_yet' });
    expect(p.groups).toEqual([]);
    expect(m.query.mock.calls.some((c) => String(c[0]).includes('audit_findings'))).toBe(false);
  });

  it('completed with zero findings is passed', async () => {
    const m = setup([projectRow()], []);
    const p = (await m.svc.appsec(user)).projects[0]!;
    expect(p.checks[0]!.outcome).toBe('passed');
    expect(p.summary.total).toBe(0);
  });

  it('findings: failed, grouped by OWASP category, summary counted', async () => {
    const m = setup([projectRow()], [findingRow(), findingRow({ id: '77777777-7777-4777-8777-777777777777', severity: 'low' })]);
    const p = (await m.svc.appsec(user)).projects[0]!;
    expect(p.checks[0]!.outcome).toBe('failed');
    expect(p.groups).toEqual([{ key: 'A03', label: 'A03:2021 Injection', count: 2 }]);
    expect(p.summary).toMatchObject({ total: 2, bySeverity: { high: 1, low: 1 } });
  });

  it('queries module 01 with bound parameters through withTenant', async () => {
    const m = setup([projectRow()], []);
    await m.svc.appsec(user, PID);
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
    expect(m.query.mock.calls[0]![1]![0]).toBe(PID);
    expect(m.query.mock.calls[0]![1]![1]).toBe('01');
    expect(String(m.query.mock.calls[0]![0])).not.toContain(PID);
  });

  it('404 when a specific project is not visible', async () => {
    const m = setup([], []);
    await expect(m.svc.appsec(user, PID)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('SecurityModulesService.infrastructure', () => {
  it('uses module 13, groups by resource kind', async () => {
    const m = setup(
      [projectRow()],
      [
        findingRow({ module_id: '13', file_path: 'Dockerfile', cwe: [], rule_id: 'DS002' }),
        findingRow({ id: '77777777-7777-4777-8777-777777777777', module_id: '13', file_path: 'main.tf', cwe: [] }),
      ],
    );
    const res = await m.svc.infrastructure(user);
    expect(res.moduleId).toBe('13');
    expect(m.query.mock.calls[0]![1]![1]).toBe('13');
    const p = res.projects[0]!;
    expect(p.checks[0]).toMatchObject({ checkId: 'infra_misconfig', outcome: 'failed' });
    expect(p.groups.map((g) => g.key)).toEqual(['Dockerfile', 'Terraform']);
  });

  it('not_applicable module keeps its reason and is not clean', async () => {
    const m = setup(
      [projectRow({ module_status: 'not_applicable', reason_code: 'no_iac_files', reason: 'No infrastructure files found' })],
      [],
    );
    const c = (await m.svc.infrastructure(user)).projects[0]!.checks[0]!;
    expect(c).toMatchObject({ outcome: 'not_applicable', reasonCode: 'no_iac_files' });
  });
});

describe('SecurityModulesService: outcome and totals come from per-audit COUNT, not the capped list', () => {
  const PID2 = '33333333-3333-4333-8333-333333333399';
  const AID2 = '55555555-5555-4555-8555-555555555599';

  it('a project with only low findings is failed while another project exceeds the list cap', async () => {
    const big = Array.from({ length: 5000 }, (_, i) =>
      findingRow({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, audit_id: AID2, severity: 'high', line: i }),
    );
    const m = setup(
      [projectRow(), projectRow({ project_id: PID2, project_name: 'Big', audit_id: AID2 })],
      big,
      [
        { audit_id: AID, severity: 'low', n: 1 },
        { audit_id: AID2, severity: 'high', n: 6000 },
      ],
    );
    const res = await m.svc.appsec(user);
    const a = res.projects.find((p) => p.projectId === PID)!;
    const b = res.projects.find((p) => p.projectId === PID2)!;
    expect(a.checks[0]!.outcome).toBe('failed');
    expect(a.summary).toMatchObject({ total: 1, bySeverity: { low: 1 } });
    expect(b.summary.total).toBe(6000);
    expect(b.findings).toHaveLength(5000);
  });

  it('infrastructure uses the same grouped count and per-audit cap', async () => {
    const m = setup([projectRow()], []);
    await m.svc.infrastructure(user);
    const sqls = m.query.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes('count(*)') && s.includes('GROUP BY f.audit_id, f.severity'))).toBe(true);
    expect(sqls.some((s) => s.includes('PARTITION BY f.audit_id'))).toBe(true);
  });
});
