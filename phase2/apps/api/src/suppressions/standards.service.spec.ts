import { BadRequestException, NotFoundException } from '@nestjs/common';
import { StandardsController } from './standards.controller';
import { StandardsService } from './standards.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '44444444-4444-4444-8444-444444444444';
const P1 = '33333333-3333-4333-8333-333333333331';
const P2 = '33333333-3333-4333-8333-333333333332';
const A1 = '55555555-5555-4555-8555-555555555551';
const user = { orgId: ORG, userId: USER, role: 'member', sessionId: 's' } as never;

function setup(s: { projects?: unknown[]; modules?: unknown[]; findings?: unknown[] }) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('FROM projects p')) return { rows: s.projects ?? [], rowCount: (s.projects ?? []).length };
    if (sql.includes('FROM audit_modules')) return { rows: s.modules ?? [], rowCount: 0 };
    if (sql.includes('FROM findings')) return { rows: s.findings ?? [], rowCount: 0 };
    return { rows: [], rowCount: 0 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  return { svc: new StandardsService(db as never), calls, db };
}

const proj = (id: string, name: string, audit: string | null) => ({
  project_id: id,
  project_name: name,
  audit_id: audit,
  audit_finished_at: audit ? new Date('2026-03-01T00:00:00Z') : null,
});

describe('StandardsService.view', () => {
  it('counts only modules that completed in the latest audit and are implemented', async () => {
    const m = setup({
      projects: [proj(P1, 'Alpha', A1)],
      // 09 completed but is not in IMPLEMENTED_MODULES of the live shared package until the integrator adds it;
      // '05' completed and is implemented; '01' is not listed as completed so it must not count.
      modules: [
        { audit_id: A1, module_id: '05' },
        { audit_id: A1, module_id: '99' },
      ],
      findings: [{ project_id: P1, cwe: ['CWE-1104'], severity: 'high' }],
    });
    const r = await m.svc.view(user, 'owasp_top10_2021');
    const cats = Object.fromEntries(r.categories.map((c) => [c.id, c]));
    expect(cats.A06).toMatchObject({ assessment: 'assessed', findingCount: 1 });
    expect(cats.A03).toMatchObject({ assessment: 'not_assessed' });
    expect(r).toMatchObject({ projectId: null, asOf: '2026-03-01T00:00:00.000Z', projectsIncluded: 1, projectsWithoutAudit: 0 });
    expect(r.disclaimer).toMatch(/not a compliance report/i);
    expect(r.standardName).toBe('OWASP Top 10 (2021)');
  });

  it('only reads modules with status completed, and only active findings (bound parameters)', async () => {
    const m = setup({ projects: [proj(P1, 'Alpha', A1)] });
    await m.svc.view(user, 'owasp_top10_2021', P1);
    expect(m.calls.find((c) => c.sql.includes('FROM audit_modules'))!.sql).toMatch(/status = 'completed'/);
    const f = m.calls.find((c) => c.sql.includes('FROM findings'))!;
    expect(f.params[1]).toEqual(['open', 'acknowledged', 'reopened']);
    expect(m.calls[0]!.params[0]).toBe(P1);
    expect(m.calls[0]!.sql).not.toContain(P1);
  });

  it('a project that was never audited gives asOf null and no categories (not an all-clear)', async () => {
    const m = setup({ projects: [proj(P2, 'Beta', null)] });
    const r = await m.svc.view(user, 'owasp_api_top10_2023');
    expect(r).toMatchObject({ asOf: null, categories: [], projectsIncluded: 0, projectsWithoutAudit: 1 });
  });

  it('all projects together: assessed only if assessed in every audited project; unaudited ones are left out', async () => {
    const A2 = '55555555-5555-4555-8555-555555555552';
    const m = setup({
      projects: [proj(P1, 'Alpha', A1), proj(P2, 'Beta', A2), proj('33333333-3333-4333-8333-333333333333', 'Gamma', null)],
      modules: [
        { audit_id: A1, module_id: '05' },
        { audit_id: A2, module_id: '06' },
      ],
    });
    const r = await m.svc.view(user, 'owasp_top10_2021');
    const cats = Object.fromEntries(r.categories.map((c) => [c.id, c]));
    expect(cats.A06!.assessment).toBe('not_assessed'); // only Alpha ran module 05
    expect(cats.A06!.reason).toMatch(/only 1 of 2 projects/);
    expect(r).toMatchObject({ projectsIncluded: 2, projectsWithoutAudit: 1 });
  });

  it('a project filter that matches nothing is a 404', async () => {
    await expect(setup({ projects: [] }).svc.view(user, 'owasp_top10_2021', P1)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('StandardsController', () => {
  const ctl = new StandardsController({ view: jest.fn(async () => ({})) } as never);
  it('requires a known standard and a UUID project', () => {
    expect(() => ctl.get(user, undefined)).toThrow(BadRequestException);
    expect(() => ctl.get(user, 'pci_dss')).toThrow(BadRequestException);
    expect(() => ctl.get(user, 'owasp_top10_2021', 'not-a-uuid')).toThrow(BadRequestException);
    expect(() => ctl.get(user, 'owasp_top10_2021', P1)).not.toThrow();
  });
});
