import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { MAX_BASELINE_FINDINGS } from '@audit/shared';
import { BaselineService } from './baseline.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '44444444-4444-4444-8444-444444444444';
const AUDIT = '55555555-5555-4555-8555-555555555555';
const user = { orgId: ORG, userId: USER, role: 'owner', sessionId: 's' } as never;

const item = (n: number) => ({
  id: `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`,
  rule_id: 'r',
  title: 'Fixed title',
  severity: 'high',
  file_path: `src/f${n}.ts`,
  line: n,
  status: 'open',
});

function setup(opts: { auditStatus?: string | null; total?: number; rows?: unknown[]; actImpl?: (...a: unknown[]) => Promise<unknown> } = {}) {
  const rows = opts.rows ?? [item(1), item(2), item(3)];
  const calls: { sql: string; params: unknown[] }[] = [];
  const status = opts.auditStatus === undefined ? 'completed' : opts.auditStatus;
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('FROM audits')) return { rows: status === null ? [] : [{ status }], rowCount: status === null ? 0 : 1 };
    if (sql.includes('count(DISTINCT')) return { rows: [{ n: opts.total ?? rows.length }], rowCount: 1 };
    if (sql.includes('FROM finding_occurrences')) return { rows, rowCount: rows.length };
    return { rows: [], rowCount: 1 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const act = jest.fn<Promise<unknown>, unknown[]>(opts.actImpl ?? (async () => ({})));
  const svc = new BaselineService(db as never, { act } as never);
  return { svc, act, calls, db };
}

describe('BaselineService.preview', () => {
  it('lists the active findings of the audit with the cap and a bound audit id', async () => {
    const m = setup();
    const r = await m.svc.preview(user, AUDIT);
    expect(r).toMatchObject({ auditId: AUDIT, total: 3, cap: MAX_BASELINE_FINDINGS, exceedsCap: false });
    expect(r.items.map((i) => i.findingId)).toEqual([item(1).id, item(2).id, item(3).id]);
    expect(m.calls.every((c) => !c.sql.includes(AUDIT))).toBe(true);
  });
  it('reports exceedsCap and returns at most the cap', async () => {
    const many = Array.from({ length: MAX_BASELINE_FINDINGS + 1 }, (_, i) => item(i));
    const r = await setup({ rows: many, total: 900 }).svc.preview(user, AUDIT);
    expect(r.exceedsCap).toBe(true);
    expect(r.items).toHaveLength(MAX_BASELINE_FINDINGS);
  });
  it('unknown audit is 404; an unfinished audit is 409', async () => {
    await expect(setup({ auditStatus: null }).svc.preview(user, AUDIT)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ auditStatus: 'running' }).svc.preview(user, AUDIT)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('BaselineService.apply', () => {
  const body = { auditId: AUDIT, reason: 'Baseline of the first audit' };

  it('accepts every listed finding through FindingsService.act with one justification', async () => {
    const m = setup();
    const r = await m.svc.apply(user, body);
    expect(r).toEqual({ auditId: AUDIT, applied: 3, skipped: 0 });
    expect(m.act).toHaveBeenCalledTimes(3);
    for (const call of m.act.mock.calls) {
      expect(call[0]).toBe(user);
      expect(call[2]).toBe('accept_risk');
      expect(call[3]).toEqual({ justification: 'Baseline: Baseline of the first audit' });
    }
  });

  it('refuses when the list is not the one the user saw (expectedCount mismatch): nothing is accepted', async () => {
    const m = setup();
    await expect(m.svc.apply(user, { ...body, expectedCount: 2 })).rejects.toBeInstanceOf(ConflictException);
    expect(m.act).not.toHaveBeenCalled();
  });

  it('refuses more than the cap instead of cutting the list', async () => {
    const m = setup({ rows: [item(1)], total: MAX_BASELINE_FINDINGS + 1 });
    await expect(m.svc.apply(user, body)).rejects.toBeInstanceOf(BadRequestException);
    expect(m.act).not.toHaveBeenCalled();
  });

  it('skips findings that changed state meanwhile (409/404) and counts them; other errors propagate', async () => {
    const m = setup({
      actImpl: async (_user: unknown, id: unknown) => {
        if (id === item(2).id) throw new ConflictException('changed');
        if (id === item(3).id) throw new NotFoundException('gone');
        return {};
      },
    });
    expect(await m.svc.apply(user, body)).toEqual({ auditId: AUDIT, applied: 1, skipped: 2 });

    const boom = setup({ actImpl: async () => { throw new Error('db down'); } });
    await expect(boom.svc.apply(user, body)).rejects.toThrow('db down');
  });

  it('writes one summary audit row with counts only (reason not copied)', async () => {
    const m = setup();
    await m.svc.apply(user, body);
    const log = m.calls.find((c) => c.sql.includes('INSERT INTO audit_log'))!;
    expect(log.params[0]).toBe(ORG);
    expect(JSON.parse(log.params[3] as string)).toEqual({ applied: 3, skipped: 0, listed: 3 });
    expect(JSON.stringify(log.params)).not.toContain('Baseline of the first audit');
  });
});
