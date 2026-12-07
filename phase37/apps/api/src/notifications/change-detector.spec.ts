// Jest. The SQL itself needs a database (integration test, written later by the integrator); here we pin the control
// flow, the bound parameters and the semantic clauses that keep alerts consistent with the compare page.
import { detectChanges } from './change-detector';

const ORG = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const HEAD = '33333333-3333-4333-8333-333333333333';
const BASE = '44444444-4444-4444-8444-444444444444';
const HEAD_CREATED = new Date('2026-06-10T00:00:00Z');

function client(o: { head?: boolean; base?: boolean; counts?: { severity: string; n: string }[]; critical?: { id: string; rule_id: string }[]; regressed?: string }) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('SELECT created_at FROM audits')) return { rows: o.head === false ? [] : [{ created_at: HEAD_CREATED }] };
    if (sql.includes('SELECT a.id FROM audits a')) return { rows: o.base === false ? [] : [{ id: BASE }] };
    if (sql.includes('GROUP BY f.severity')) return { rows: o.counts ?? [] };
    if (sql.includes("f.severity = 'critical'")) return { rows: o.critical ?? [] };
    return { rows: [{ n: o.regressed ?? '0' }] };
  });
  return { c: { query } as never, calls };
}

describe('detectChanges', () => {
  it('no baseline audit: unknown (null), never zero, and no finding queries run', async () => {
    const { c, calls } = client({ base: false });
    expect(await detectChanges(c, ORG, PROJECT, HEAD)).toEqual({ baselineAuditId: null, newCounts: null, criticalNew: [], regressedCount: 0 });
    expect(calls).toHaveLength(2);
  });

  it('a missing head audit (should not happen) is also "unknown"', async () => {
    const { c } = client({ head: false });
    expect((await detectChanges(c, ORG, PROJECT, HEAD)).baselineAuditId).toBeNull();
  });

  it('fills every severity key (zeros included) from the grouped counts', async () => {
    const { c } = client({ counts: [{ severity: 'critical', n: '2' }, { severity: 'low', n: '5' }], critical: [{ id: 'f1', rule_id: 'r1' }], regressed: '3' });
    expect(await detectChanges(c, ORG, PROJECT, HEAD)).toEqual({
      baselineAuditId: BASE,
      newCounts: { critical: 2, high: 0, medium: 0, low: 5, info: 0 },
      criticalNew: [{ findingId: 'f1', ruleId: 'r1' }],
      regressedCount: 3,
    });
  });

  it('the baseline is the latest COMPLETED audit of the SAME project created BEFORE head, excluding head', async () => {
    const { c, calls } = client({});
    await detectChanges(c, ORG, PROJECT, HEAD);
    const q = calls.find((x) => x.sql.includes('SELECT a.id FROM audits a'))!;
    expect(q.sql).toContain("a.status IN ('completed', 'completed_partial')");
    expect(q.sql).toContain('a.project_id = $2');
    expect(q.sql).toContain('a.id <> $3');
    expect(q.sql).toContain('a.created_at < $4');
    expect(q.sql).toContain('ORDER BY a.created_at DESC LIMIT 1');
    expect(q.params).toEqual([ORG, PROJECT, HEAD, HEAD_CREATED]);
  });

  it('"new" means newly introduced: the module must have COMPLETED in the baseline, and accepted/false-positive findings never alert', async () => {
    const { c, calls } = client({});
    await detectChanges(c, ORG, PROJECT, HEAD);
    const finding = calls.filter((x) => x.sql.includes('finding_occurrences'));
    expect(finding).toHaveLength(3);
    for (const q of finding) {
      expect(q.sql).toContain("bm.status = 'completed'");
      expect(q.sql).toContain("f.status NOT IN ('accepted_risk', 'false_positive')");
      expect(q.params).toEqual([BASE, HEAD, HEAD_CREATED]);
    }
  });

  it('regressed findings are counted separately and excluded from the new/critical-new lists', async () => {
    const { c, calls } = client({});
    await detectChanges(c, ORG, PROJECT, HEAD);
    const counts = calls.find((x) => x.sql.includes('GROUP BY f.severity'))!;
    const critical = calls.find((x) => x.sql.includes("f.severity = 'critical'"))!;
    const regressed = calls.filter((x) => x.sql.includes('count(*) AS n') && !x.sql.includes('GROUP BY'))[0]!;
    expect(counts.sql).toContain("NOT EXISTS (SELECT 1 FROM finding_events e");
    expect(critical.sql).toContain('NOT EXISTS (SELECT 1 FROM finding_events e');
    expect(regressed.sql).toMatch(/AND EXISTS \(SELECT 1 FROM finding_events e/);
  });

  it('reads ids, severities and rule ids only: no title, path, line or snippet column is selected', async () => {
    const { c, calls } = client({});
    await detectChanges(c, ORG, PROJECT, HEAD);
    for (const q of calls) {
      expect(q.sql).not.toMatch(/f\.(title|file_path|line|snippet|message)/);
    }
  });
});
