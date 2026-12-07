import { NotFoundException } from '@nestjs/common';
import { OverviewService, moduleCellOutcome } from './overview.service';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const AID = '55555555-5555-4555-8555-555555555555';
const PID = '33333333-3333-4333-8333-333333333333';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

function setup(handler: (sql: string, params?: unknown[]) => { rows: unknown[] }) {
  const query = jest.fn(async (sql: string, params?: unknown[]) => handler(sql, params));
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new OverviewService({ withTenant } as never), query, withTenant };
}

describe('OverviewService.overview', () => {
  it('empty org: honest zeros, nulls and empty lists, through withTenant', async () => {
    const m = setup((sql) => {
      if (sql.includes('AS audits_running')) return { rows: [{ projects: 0, audits_running: 0 }] };
      if (sql.includes('AS never_audited')) return { rows: [{ never_audited: 0, failed_recent: 0 }] };
      if (sql.includes('count(*)::int AS total')) return { rows: [{ total: 0, partial: 0 }] };
      return { rows: [] };
    });
    const res = await m.svc.overview(user);
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
    expect(res.tiles).toEqual({ projects: 0, openCritical: 0, openHigh: 0, verifiedResolved30d: 0, auditsRunning: 0 });
    expect(res.latestScores).toBeNull();
    expect(res.trend).toEqual([]);
    expect(res.recentAudits).toEqual([]);
    expect(res.moduleMatrix).toEqual([]);
    expect(res.attention).toEqual([]);
    expect(res.coverageHealth).toEqual({ auditsTotal: 0, auditsPartial: 0, partialPct: 0, topReasons: [] });
    expect(res.riskDistribution).toHaveLength(5);
    expect(res.riskDistribution.every((r) => r.confirmed === 0 && r.likely === 0 && r.potential === 0)).toBe(true);
  });

  it('counts open critical/high from the findings table with bound status list', async () => {
    const m = setup((sql) => {
      if (sql.includes('AS audits_running')) return { rows: [{ projects: 2, audits_running: 1 }] };
      if (sql.includes('FROM findings\n          WHERE status = ANY')) {
        return { rows: [{ severity: 'critical', n: 3 }, { severity: 'high', n: '4' }] };
      }
      if (sql.includes('AS never_audited')) return { rows: [{ never_audited: 1, failed_recent: 0 }] };
      if (sql.includes('count(*)::int AS total')) return { rows: [{ total: 4, partial: 1 }] };
      return { rows: [] };
    });
    const res = await m.svc.overview(user);
    expect(res.tiles).toMatchObject({ projects: 2, openCritical: 3, openHigh: 4, auditsRunning: 1 });
    expect(res.coverageHealth.partialPct).toBe(25);
    expect(res.attention.map((a) => a.kind)).toEqual(['critical', 'high', 'partial', 'no_audit']);
    const call = m.query.mock.calls.find((c) => String(c[0]).includes('FROM findings\n          WHERE status = ANY'))!;
    expect(call[1]).toEqual([['open', 'acknowledged', 'reopened']]);
  });
});

describe('OverviewService other endpoints', () => {
  it('scores: hidden audit and missing summary are both 404, never invented', async () => {
    const hidden = setup(() => ({ rows: [] }));
    await expect(hidden.svc.scores(user, AID)).rejects.toBeInstanceOf(NotFoundException);
    const none = setup((sql) => (sql.includes('FROM audits') ? { rows: [{ id: AID }] } : { rows: [] }));
    await expect(none.svc.scores(user, AID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('coverage: no stored checks reports 0 coverage and partial, with no modules', async () => {
    const m = setup((sql) => (sql.includes('FROM audits') ? { rows: [{ id: AID }] } : { rows: [] }));
    const res = await m.svc.coverage(user, AID);
    expect(res).toEqual({ auditId: AID, modules: [], overallCoverage: 0, partial: true });
  });

  it('project overview: project without audits has null scores and empty sparkline', async () => {
    const m = setup((sql) => (sql.includes('FROM projects') ? { rows: [{ id: PID }] } : { rows: [] }));
    const res = await m.svc.projectOverview(user, PID);
    expect(res.latestAuditId).toBeNull();
    expect(res.scores).toBeNull();
    expect(res.sparkline).toEqual([]);
    expect(res.openBySeverity).toEqual({ critical: 0, high: 0, medium: 0, low: 0, info: 0 });
  });

  it('project overview: unknown project is 404', async () => {
    const m = setup(() => ({ rows: [] }));
    await expect(m.svc.projectOverview(user, PID)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('moduleCellOutcome', () => {
  it('uses the worst stored outcome and never invents passed', () => {
    expect(moduleCellOutcome('completed', ['passed', 'not_assessed'])).toBe('not_assessed');
    expect(moduleCellOutcome('completed', ['passed', 'failed', 'not_assessed'])).toBe('failed');
    expect(moduleCellOutcome('completed', ['passed', 'error'])).toBe('error');
    expect(moduleCellOutcome('completed', ['not_applicable'])).toBe('not_applicable');
    expect(moduleCellOutcome('completed', ['passed'])).toBe('passed');
    expect(moduleCellOutcome('completed', null)).toBe('not_assessed');
  });
});
