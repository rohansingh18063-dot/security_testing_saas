import { PromotionService } from './promotion.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const AUDIT = '55555555-5555-4555-8555-555555555555';

const auditFinding = (over: Record<string, unknown> = {}) => ({
  id: '77777777-7777-4777-8777-777777777771',
  module_id: '06',
  scanner: 'gitleaks',
  scanner_version: '8.0.0',
  rule_id: 'fake-rule',
  title: 'Fake finding',
  description: null,
  severity: 'high',
  confidence: 'likely',
  file_path: 'src/a.ts',
  line: 3,
  cwe: ['CWE-798'],
  package_ecosystem: null,
  package_name: null,
  installed_version: null,
  fixed_version: null,
  cvss_score: null,
  ...over,
});

interface Setup {
  auditFindings?: unknown[];
  /** Status of findings that already exist (all fingerprints share it). null = nothing exists yet. */
  existingStatus?: string | null;
  completedModules?: string[];
  resolveCandidates?: { id: string; module_id: string; status: string }[];
  expiredIds?: string[];
}

function setup(o: Setup) {
  const calls: { tag: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    const tag = /\/\* (promo:[a-z-]+) \*\//.exec(sql)?.[1] ?? 'untagged';
    calls.push({ tag, params });
    switch (tag) {
      case 'promo:audit':
        return { rows: [{ detected_at: new Date('2026-01-02T00:00:00Z') }] };
      case 'promo:expire-select':
        return { rows: (o.expiredIds ?? []).map((id) => ({ id })) };
      case 'promo:load':
        // Only the first page has rows; a short page ends the paging loop.
        return { rows: (params[1] as number) === 0 ? (o.auditFindings ?? []) : [] };
      case 'promo:insert':
        // Nothing exists yet: every fingerprint is newly inserted.
        return { rows: o.existingStatus == null ? (params[4] as string[]).map((fingerprint) => ({ fingerprint })) : [], rowCount: 0 };
      case 'promo:existing':
        return {
          rows: (params[1] as string[]).map((fingerprint, i) => ({
            id: `88888888-8888-4888-8888-88888888888${i}`,
            fingerprint,
            status: o.existingStatus ?? 'open',
          })),
        };
      case 'promo:occurrences':
        return { rows: [], rowCount: (params[3] as string[]).length };
      case 'promo:modules':
        return { rows: (o.completedModules ?? []).map((module_id) => ({ module_id, scanner: 'gitleaks', scanner_version: '8.0.0' })) };
      case 'promo:resolve-select':
        return { rows: o.resolveCandidates ?? [] };
      default:
        return { rows: [], rowCount: 0 };
    }
  });
  const svc = new PromotionService();
  const run = () => svc.promote({ client: { query } as never, orgId: ORG, auditId: AUDIT, projectId: PROJECT });
  const tags = () => calls.map((c) => c.tag);
  return { run, calls, tags, query };
}

describe('PromotionService.promote', () => {
  it('creates a new finding as open with a detected event and an occurrence', async () => {
    const m = setup({ auditFindings: [auditFinding()], existingStatus: null });
    const stats = await m.run();
    expect(stats.created).toBe(1);
    expect(stats.reopened).toBe(0);
    expect(m.tags()).toEqual(expect.arrayContaining(['promo:insert', 'promo:event-detected', 'promo:occurrences']));
    expect(m.tags()).not.toContain('promo:reopen');
    // New rows are inserted straight as 'open' (status is a SQL literal, not a parameter).
    const insertSql = m.query.mock.calls.find((c) => String(c[0]).includes('promo:insert'))![0] as string;
    expect(insertSql).toContain("'open'");
  });

  it('reopens a verified_resolved finding that is detected again (event first, then +1 reopen_count)', async () => {
    const m = setup({ auditFindings: [auditFinding()], existingStatus: 'verified_resolved' });
    const stats = await m.run();
    expect(stats.created).toBe(0);
    expect(stats.reopened).toBe(1);
    const t = m.tags();
    expect(t.indexOf('promo:event-reopened')).toBeGreaterThan(-1);
    expect(t.indexOf('promo:event-reopened')).toBeLessThan(t.indexOf('promo:reopen'));
    const sql = m.query.mock.calls.find((c) => String(c[0]).includes('promo:reopen */'))![0] as string;
    expect(sql).toContain('reopen_count = reopen_count + 1');
  });

  it.each(['open', 'acknowledged', 'accepted_risk', 'false_positive', 'reopened'])(
    'a %s finding that is seen again keeps its status (no reopen, no new event)',
    async (status) => {
      const m = setup({ auditFindings: [auditFinding()], existingStatus: status });
      const stats = await m.run();
      expect(stats.reopened).toBe(0);
      expect(stats.created).toBe(0);
      expect(m.tags()).not.toContain('promo:reopen');
      expect(m.tags()).not.toContain('promo:event-detected');
      expect(m.tags()).toContain('promo:refresh');
    },
  );

  it('is idempotent: a retry with everything in place writes no status changes and no events', async () => {
    const m = setup({ auditFindings: [auditFinding()], existingStatus: 'open' });
    await m.run();
    const writes = m.tags().filter((t) => ['promo:event-detected', 'promo:event-reopened', 'promo:reopen', 'promo:verified-event', 'promo:resolve-update'].includes(t));
    expect(writes).toEqual([]);
  });

  it('modules that did not complete (not_assessed, error, not_applicable) never resolve anything', async () => {
    const m = setup({
      auditFindings: [],
      completedModules: [], // the SQL only returns audit_modules.status = 'completed' rows
      resolveCandidates: [{ id: '99999999-9999-4999-8999-999999999999', module_id: '06', status: 'open' }],
    });
    const stats = await m.run();
    expect(stats.resolved).toBe(0);
    expect(m.tags()).not.toContain('promo:resolve-select');
    expect(m.tags()).not.toContain('promo:verified-event');
    expect(m.tags()).not.toContain('promo:resolve-update');
    const modulesSql = m.query.mock.calls.find((c) => String(c[0]).includes('promo:modules'))![0] as string;
    expect(modulesSql).toContain("m.status = 'completed'");
  });

  it('a completed module resolves findings it did not see, only from open/acknowledged/reopened, with evidence', async () => {
    const m = setup({
      auditFindings: [],
      completedModules: ['06'],
      resolveCandidates: [{ id: '99999999-9999-4999-8999-999999999999', module_id: '06', status: 'open' }],
    });
    const stats = await m.run();
    expect(stats.resolved).toBe(1);
    const select = m.calls.find((c) => c.tag === 'promo:resolve-select')!;
    expect(select.params[1]).toEqual(['06']); // restricted to completed modules
    expect(select.params[2]).toEqual(['open', 'acknowledged', 'reopened']); // never accepted_risk / false_positive
    const ev = m.calls.find((c) => c.tag === 'promo:verified-event')!;
    expect(ev.params[1]).toBe(AUDIT);
    expect(ev.params[3]).toEqual(['gitleaks']);
    expect(ev.params[4]).toEqual(['8.0.0']);
    const t = m.tags();
    expect(t.indexOf('promo:verified-event')).toBeLessThan(t.indexOf('promo:resolve-update'));
  });

  it('only the completed modules are passed: a finding of another module is not a candidate', async () => {
    const m = setup({ auditFindings: [], completedModules: ['05'], resolveCandidates: [] });
    await m.run();
    expect(m.calls.find((c) => c.tag === 'promo:resolve-select')!.params[1]).toEqual(['05']);
  });

  it('reopens accepted risks whose accepted_until has passed, before promoting', async () => {
    const m = setup({ auditFindings: [], expiredIds: ['99999999-9999-4999-8999-999999999991'] });
    const stats = await m.run();
    expect(stats.acceptanceExpired).toBe(1);
    expect(m.tags().indexOf('promo:expire-update')).toBeLessThan(m.tags().indexOf('promo:load'));
  });

  it('does nothing when the audit is not visible', async () => {
    const query = jest.fn(async () => ({ rows: [] }));
    const stats = await new PromotionService().promote({ client: { query } as never, orgId: ORG, auditId: AUDIT, projectId: PROJECT });
    expect(stats.created + stats.resolved + stats.occurrences).toBe(0);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('gives two findings of one rule in one file different fingerprints (occurrence index, line excluded)', async () => {
    const m = setup({
      auditFindings: [auditFinding(), auditFinding({ id: '77777777-7777-4777-8777-777777777772', line: 9 })],
      existingStatus: null,
    });
    await m.run();
    const insert = m.calls.find((c) => c.tag === 'promo:insert')!;
    const fps = insert.params[4] as string[];
    expect(fps).toHaveLength(2);
    expect(new Set(fps).size).toBe(2);
    expect(fps.every((f) => /^[0-9a-f]{64}$/.test(f))).toBe(true);
  });

  it('uses bound parameters only: no row value appears inside any SQL text', async () => {
    const m = setup({ auditFindings: [auditFinding({ title: 'UNIQUE-TITLE-MARKER' })], existingStatus: null });
    await m.run();
    for (const [sql] of m.query.mock.calls) {
      expect(String(sql)).not.toContain('UNIQUE-TITLE-MARKER');
      expect(String(sql)).not.toContain(AUDIT);
    }
  });

  const pkgFinding = (id: string, installed: string) =>
    auditFinding({ id, module_id: '05', rule_id: 'CVE-2024-0001', file_path: 'package-lock.json', line: null,
      package_ecosystem: 'npm', package_name: 'left-pad', installed_version: installed });

  it('two versions of one package get two stable, different fingerprints, ordered by installed_version in SQL', async () => {
    const rows = [pkgFinding('77777777-7777-4777-8777-777777777771', '1.0.0'), pkgFinding('77777777-7777-4777-8777-777777777772', '2.0.0')];
    const a = setup({ auditFindings: rows, existingStatus: null });
    await a.run();
    const fpsA = a.calls.find((c) => c.tag === 'promo:insert')!.params[4] as string[];
    expect(new Set(fpsA).size).toBe(2);
    // Same rows again (retry): identical fingerprints in identical order.
    const b = setup({ auditFindings: rows, existingStatus: null });
    await b.run();
    expect(b.calls.find((c) => c.tag === 'promo:insert')!.params[4]).toEqual(fpsA);
    // The occurrence index depends on the load ORDER BY: installed_version must come before line and id.
    const loadSql = String(a.query.mock.calls.find(([sql]) => String(sql).includes('promo:load'))![0]);
    const order = loadSql.slice(loadSql.indexOf('ORDER BY'));
    expect(order.indexOf('installed_version')).toBeGreaterThan(-1);
    expect(order.indexOf('installed_version')).toBeLessThan(order.indexOf('line'));
    expect(order.indexOf('line')).toBeLessThan(order.indexOf(' id'));
  });

  it('hook idempotency: a second run for the same audit writes no new findings and the same occurrences key', async () => {
    const rows = [auditFinding()];
    const first = setup({ auditFindings: rows, existingStatus: null });
    const s1 = await first.run();
    expect(s1.created).toBe(1);
    const retry = setup({ auditFindings: rows, existingStatus: 'open' });
    const s2 = await retry.run();
    expect(s2.created).toBe(0);
    expect(retry.calls.find((c) => c.tag === 'promo:insert')!.params[4]).toEqual(first.calls.find((c) => c.tag === 'promo:insert')!.params[4]);
    for (const [sql] of retry.query.mock.calls) {
      if (String(sql).includes('promo:insert') || String(sql).includes('promo:occurrences')) expect(String(sql)).toContain('ON CONFLICT');
    }
  });
});
