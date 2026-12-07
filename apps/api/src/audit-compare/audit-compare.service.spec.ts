import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AuditCompareService } from './audit-compare.service';
import { capList, toCoverageChanges } from './audit-compare.mapper';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PID = '33333333-3333-4333-8333-333333333333';
const PID2 = '33333333-3333-4333-8333-333333333334';
const BASE = '55555555-5555-4555-8555-555555555551';
const HEAD = '55555555-5555-4555-8555-555555555552';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

const auditRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  project_id: PID,
  project_name: 'Shop',
  profile: 'quick',
  status: 'completed',
  created_at: new Date('2026-01-02T00:00:00Z'),
  finished_at: new Date('2026-01-02T00:05:00Z'),
  counts: { completed: 2 },
  ...over,
});

const finding = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  project_id: PID,
  project_name: 'Shop',
  module_id: '01',
  rule_id: 'rule.x',
  title: 'Something',
  severity: 'high',
  confidence: 'likely',
  status: 'open',
  file_path: 'src/a.ts',
  line: 3,
  first_detected_at: new Date('2026-01-01T00:00:00Z'),
  last_detected_at: new Date('2026-01-02T00:00:00Z'),
  standards: { owaspTop10: ['A03:2021 Injection'] },
  ...over,
});

type Script = Record<string, unknown[]>;

// Fake DbService: `script` maps a SQL fragment (the /* compare:x */ tags) to rows; first match wins.
function setup(script: Script) {
  const sqls: string[] = [];
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    sqls.push(sql);
    for (const [frag, rows] of Object.entries(script)) if (sql.includes(frag)) return { rows };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  const svc = new AuditCompareService({ withTenant } as never);
  return { svc, query, sqls };
}

const bothAudits = { 'FROM audits a': [auditRow(BASE), auditRow(HEAD)] };

describe('AuditCompareService', () => {
  it('rejects the same audit on both sides with 400 before touching the database', async () => {
    const m = setup({});
    await expect(m.svc.compare(user, BASE, BASE)).rejects.toBeInstanceOf(BadRequestException);
    expect(m.query).not.toHaveBeenCalled();
  });

  it('is 404 when either audit is invisible (other org or missing)', async () => {
    const m = setup({ 'FROM audits a': [auditRow(BASE)] });
    await expect(m.svc.compare(user, BASE, HEAD)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('is 400 when the audits belong to different projects', async () => {
    const m = setup({ 'FROM audits a': [auditRow(BASE), auditRow(HEAD, { project_id: PID2 })] });
    await expect(m.svc.compare(user, BASE, HEAD)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns new, resolved and regressed lists as separate sets, plus the unchanged count', async () => {
    const m = setup({
      ...bothAudits,
      'compare:new': [finding('n1')],
      'compare:regressed': [finding('g1', { severity: 'critical' })],
      'compare:resolved': [finding('r1'), finding('r2')],
      'compare:unchanged': [{ n: '4' }],
    });
    const out = await m.svc.compare(user, BASE, HEAD);
    expect(out.new.map((f) => f.id)).toEqual(['n1']);
    expect(out.regressed.map((f) => f.id)).toEqual(['g1']);
    expect(out.resolved.map((f) => f.id)).toEqual(['r1', 'r2']);
    expect(out.unchangedCount).toBe(4);
    expect(out.truncated).toBe(false);
    expect(out.base.id).toBe(BASE);
    expect(out.head.id).toBe(HEAD);
  });

  it('resolved only counts findings whose module completed in head (SQL guard)', async () => {
    const m = setup({ ...bothAudits });
    await m.svc.compare(user, BASE, HEAD);
    const resolved = m.sqls.find((s) => s.includes('compare:resolved'))!;
    expect(resolved).toMatch(/FROM audit_modules m/);
    expect(resolved).toMatch(/m\.audit_id = \$2 AND m\.module_id = f\.module_id AND m\.status = 'completed'/);
    // Base occurrence required, head occurrence forbidden.
    expect(resolved).toMatch(/WHERE b\.audit_id = \$1/);
    expect(resolved).toMatch(/NOT EXISTS \(SELECT 1 FROM finding_occurrences h WHERE h\.finding_id = f\.id AND h\.audit_id = \$2\)/);
  });

  it('new excludes and regressed requires an earlier verified event (SQL guard)', async () => {
    const m = setup({ ...bothAudits });
    await m.svc.compare(user, BASE, HEAD);
    const created = m.sqls.find((s) => s.includes('compare:new'))!;
    const regressed = m.sqls.find((s) => s.includes('compare:regressed'))!;
    expect(created).toMatch(/AND NOT EXISTS \(SELECT 1 FROM finding_events e/);
    expect(regressed).toMatch(/AND EXISTS \(SELECT 1 FROM finding_events e/);
    expect(regressed).toContain("e.type = 'verified'");
    // The head audit creation time is passed as $3 to both.
    const call = m.query.mock.calls.find((c) => String(c[0]).includes('compare:regressed'))!;
    expect(call[1]).toEqual([BASE, HEAD, new Date('2026-01-02T00:00:00Z')]);
  });

  it('caps each list at 500 and sets truncated', async () => {
    const many = Array.from({ length: 501 }, (_, i) => finding(`n${i}`));
    const m = setup({ ...bothAudits, 'compare:new': many });
    const out = await m.svc.compare(user, BASE, HEAD);
    expect(out.new).toHaveLength(500);
    expect(out.truncated).toBe(true);
    // Exactly 500 rows is not truncated.
    const exact = setup({ ...bothAudits, 'compare:resolved': many.slice(0, 500) });
    const out2 = await exact.svc.compare(user, BASE, HEAD);
    expect(out2.resolved).toHaveLength(500);
    expect(out2.truncated).toBe(false);
  });

  it('reports coverage changes per module from audit_modules statuses', async () => {
    const m = setup({
      ...bothAudits,
      'compare:modules': [
        { audit_id: BASE, module_id: '01', status: 'completed' },
        { audit_id: HEAD, module_id: '01', status: 'error' },
        { audit_id: BASE, module_id: '05', status: 'completed' },
        { audit_id: HEAD, module_id: '05', status: 'completed' },
      ],
    });
    const out = await m.svc.compare(user, BASE, HEAD);
    expect(out.coverageChanges).toEqual([{ moduleId: '01', name: 'Application Security', from: 'completed', to: 'error' }]);
  });
});

describe('compare mapper helpers', () => {
  it('toCoverageChanges marks a module missing on one side', () => {
    const out = toCoverageChanges(
      [{ audit_id: 'b', module_id: '06', status: 'completed' }],
      [{ audit_id: 'h', module_id: '13', status: 'not_applicable' }],
    );
    expect(out).toEqual([
      { moduleId: '06', name: 'Secrets & Credentials', from: 'completed', to: 'not_in_audit' },
      { moduleId: '13', name: 'Infrastructure & DevOps', from: 'not_in_audit', to: 'not_applicable' },
    ]);
  });

  it('toCoverageChanges falls back to the module id for unknown modules', () => {
    const out = toCoverageChanges([], [{ audit_id: 'h', module_id: '99', status: 'completed' }]);
    expect(out[0]?.name).toBe('99');
  });

  it('capList keeps up to the cap and flags the overflow', () => {
    expect(capList([1, 2, 3], 3)).toEqual({ items: [1, 2, 3], truncated: false });
    expect(capList([1, 2, 3, 4], 3)).toEqual({ items: [1, 2, 3], truncated: true });
  });
});
