// Jest. A tiny in-memory fake stands in for the pg client; no database is touched.
import { UsageService } from './usage.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '33333333-3333-4333-8333-333333333333';

/** Fake ledger that honours ON CONFLICT (org_id, meter, source_id) DO NOTHING and answers the SUM upsert. */
function fakeClient() {
  const ledger = new Map<string, { meter: string; quantity: number; period: string }>();
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('INSERT INTO usage_events')) {
      const [org, , meter, quantity, source, period] = params as [string, unknown, string, number, string, string];
      const key = `${org}|${meter}|${source}`;
      if (ledger.has(key)) return { rowCount: 0, rows: [] };
      ledger.set(key, { meter, quantity, period });
      return { rowCount: 1, rows: [{ id: 'x' }] };
    }
    if (sql.includes('INSERT INTO usage_rollups')) {
      const period = params[1] as string;
      const sum = (m: string) =>
        [...ledger.values()].filter((e) => e.meter === m && e.period === period).reduce((s, e) => s + e.quantity, 0);
      return {
        rowCount: 1,
        rows: [{ audit_runs: String(sum('audit_run')), monitoring_runs: String(sum('monitoring_run')), llm_cost_micros: String(sum('llm_cost_micros')) }],
      };
    }
    throw new Error(`unexpected sql: ${sql.slice(0, 40)}`);
  });
  return { client: { query } as never, ledger, calls, query };
}

describe('UsageService.record', () => {
  it('stores a new event once and returns true; a replay of the same source returns false and changes nothing', async () => {
    const f = fakeClient();
    const svc = new UsageService();
    const at = new Date('2026-06-10T12:00:00Z');
    const rec = { orgId: ORG, meter: 'audit_run' as const, quantity: 1, sourceId: AUDIT, occurredAt: at };

    expect(await svc.record(f.client, rec)).toBe(true);
    expect(await svc.record(f.client, rec)).toBe(false);
    expect(await svc.record(f.client, rec)).toBe(false);

    expect(f.ledger.size).toBe(1);
    // The recomputed rollup after the replays still says 1 (SUM, not increment).
    const lastRollup = await svc.refreshRollup(f.client, ORG, '2026-06-01');
    expect(lastRollup.auditRuns).toBe(1);
  });

  it('two different sources add up; the same source id under a different meter is a different event', async () => {
    const f = fakeClient();
    const svc = new UsageService();
    const at = new Date('2026-06-10T00:00:00Z');
    await svc.record(f.client, { orgId: ORG, meter: 'audit_run', quantity: 1, sourceId: AUDIT, occurredAt: at });
    await svc.record(f.client, { orgId: ORG, meter: 'audit_run', quantity: 1, sourceId: '44444444-4444-4444-8444-444444444444', occurredAt: at });
    await svc.record(f.client, { orgId: ORG, meter: 'llm_cost_micros', quantity: 1234, sourceId: AUDIT, occurredAt: at });
    const r = await svc.refreshRollup(f.client, ORG, '2026-06-01');
    expect(r).toMatchObject({ auditRuns: 2, llmCostMicros: 1234, monitoringRuns: 0 });
  });

  it('assigns the UTC month: 23:59Z on 30 June is June, 00:00Z on 1 July is July', async () => {
    const f = fakeClient();
    const svc = new UsageService();
    await svc.record(f.client, { orgId: ORG, meter: 'audit_run', quantity: 1, sourceId: AUDIT, occurredAt: new Date('2026-06-30T23:59:59Z') });
    await svc.record(f.client, { orgId: ORG, meter: 'audit_run', quantity: 1, sourceId: '44444444-4444-4444-8444-444444444444', occurredAt: new Date('2026-07-01T00:00:00Z') });
    expect([...f.ledger.values()].map((e) => e.period)).toEqual(['2026-06-01', '2026-07-01']);
  });

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2])('rejects invalid quantity %p before any SQL', async (q) => {
    const f = fakeClient();
    await expect(new UsageService().record(f.client, { orgId: ORG, meter: 'audit_run', quantity: q, sourceId: AUDIT })).rejects.toThrow(RangeError);
    expect(f.query).not.toHaveBeenCalled();
  });

  it('uses bound parameters only: no value is interpolated into SQL', async () => {
    const f = fakeClient();
    await new UsageService().record(f.client, { orgId: ORG, meter: 'audit_run', quantity: 1, sourceId: AUDIT });
    for (const c of f.calls) {
      expect(c.sql).not.toContain(ORG);
      expect(c.sql).not.toContain(AUDIT);
    }
  });
});
