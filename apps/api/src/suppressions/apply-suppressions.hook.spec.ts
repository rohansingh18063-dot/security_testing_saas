import { ApplySuppressionsHook } from './apply-suppressions.hook';

const ORG = '11111111-1111-4111-8111-111111111111';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const AUDIT = '55555555-5555-4555-8555-555555555555';
const FP = 'a'.repeat(64);
const F1 = '77777777-7777-4777-8777-777777777771';
const F2 = '77777777-7777-4777-8777-777777777772';
const S1 = '88888888-8888-4888-8888-888888888881';
const S2 = '88888888-8888-4888-8888-888888888882';

const sup = (over: Record<string, unknown>) => ({
  id: S1,
  scope: 'finding',
  fingerprint: null,
  rule_id: null,
  path_glob: null,
  reason: 'Accepted by the team, tracked in the backlog',
  expires_at: null,
  created_at: new Date('2026-01-01T00:00:00Z'),
  ...over,
});

function setup(suppressions: unknown[], candidates: unknown[]) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('supp:load')) return { rows: suppressions, rowCount: suppressions.length };
      if (sql.includes('supp:candidates')) return { rows: candidates, rowCount: candidates.length };
      return { rows: [], rowCount: 0 };
    }),
  };
  const registry = { register: jest.fn() };
  const hook = new ApplySuppressionsHook(registry as never);
  const run = () => hook.run({ client, orgId: ORG, auditId: AUDIT, projectId: PROJECT, snapshotId: 's', finalStatus: 'completed' } as never);
  const of = (tag: string) => calls.filter((c) => c.sql.includes(tag));
  return { hook, registry, run, of, client };
}

describe('ApplySuppressionsHook', () => {
  it('registers as apply-suppressions with order 15 (after promotion 10, before scores 20)', () => {
    const { hook, registry } = setup([], []);
    hook.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(hook);
    expect(hook.name).toBe('apply-suppressions');
    expect(hook.order).toBe(15);
  });

  it('does nothing (and reads no findings) when the project has no active suppression', async () => {
    const m = setup([], []);
    await m.run();
    expect(m.of('supp:candidates')).toHaveLength(0);
    expect(m.of('supp:event')).toHaveLength(0);
  });

  it('only loads suppressions that have not expired (SQL filter) and locks the candidate rows', async () => {
    const m = setup([sup({ fingerprint: FP })], []);
    await m.run();
    expect(m.of('supp:load')[0]!.sql).toMatch(/expires_at IS NULL OR expires_at > now\(\)/);
    expect(m.of('supp:candidates')[0]!.sql).toMatch(/FOR UPDATE OF f/);
    expect(m.of('supp:candidates')[0]!.sql).toMatch(/status IN \('open', 'reopened'\)/);
  });

  it('accepts a matching finding: event with the justification and suppression id BEFORE the status update', async () => {
    const m = setup(
      [sup({ fingerprint: FP })],
      [{ id: F1, fingerprint: FP, rule_id: 'r', status: 'open', file_path: 'src/a.ts' }],
    );
    await m.run();
    const order = m.client.query.mock.calls.map((c) => (c[0] as string).match(/supp:(\w+)/)?.[1]).filter(Boolean);
    expect(order).toEqual(['load', 'candidates', 'event', 'update', 'log']);
    const ev = m.of('supp:event')[0]!;
    expect(ev.sql).toContain("'accept_risk'");
    expect(ev.params).toEqual([ORG, 'Accepted by the team, tracked in the backlog', S1, 'finding', AUDIT, null, [F1], ['open']]);
    const up = m.of('supp:update')[0]!;
    expect(up.params).toEqual([[F1], null]);
    expect(up.sql).toMatch(/status IN \('open', 'reopened'\)/);
  });

  it('sets accepted_until to the suppression expiry so promotion reopens the finding later', async () => {
    const exp = new Date('2099-09-01T00:00:00Z');
    const m = setup(
      [sup({ scope: 'rule_in_path', rule_id: 'r', path_glob: 'src/**', expires_at: exp })],
      [{ id: F1, fingerprint: FP, rule_id: 'r', status: 'reopened', file_path: 'src/x/y.ts' }],
    );
    await m.run();
    expect(m.of('supp:update')[0]!.params[1]).toBe(exp.toISOString());
    expect(m.of('supp:event')[0]!.params[5]).toBe(exp.toISOString());
  });

  it('leaves non-matching findings alone and groups matches per suppression', async () => {
    const m = setup(
      [
        sup({ id: S1, fingerprint: FP }),
        sup({ id: S2, scope: 'rule_in_path', rule_id: 'r', path_glob: 'tests/**', expires_at: new Date('2099-01-01') }),
      ],
      [
        { id: F1, fingerprint: FP, rule_id: 'other', status: 'open', file_path: 'src/a.ts' },
        { id: F2, fingerprint: 'c'.repeat(64), rule_id: 'r', status: 'open', file_path: 'tests/a.ts' },
        { id: '77777777-7777-4777-8777-777777777773', fingerprint: 'd'.repeat(64), rule_id: 'r', status: 'open', file_path: 'src/b.ts' },
      ],
    );
    await m.run();
    expect(m.of('supp:event')).toHaveLength(2);
    expect(m.of('supp:event').map((c) => c.params[2])).toEqual([S1, S2]);
    expect(m.of('supp:log')).toHaveLength(2);
    // The third finding (no match) appears in no statement.
    const sent = JSON.stringify(m.client.query.mock.calls.map((c) => c[1]));
    expect(sent).not.toContain('77777777-7777-4777-8777-777777777773');
  });

  it('writes an audit_log row per suppression with counts only (no reason, no paths)', async () => {
    const m = setup(
      [sup({ fingerprint: FP })],
      [{ id: F1, fingerprint: FP, rule_id: 'r', status: 'open', file_path: 'src/secret-name.ts' }],
    );
    await m.run();
    const log = m.of('supp:log')[0]!;
    expect(log.sql).toContain("'suppression.applied'");
    expect(log.params[0]).toBe(ORG);
    expect(log.params[1]).toBe(S1);
    expect(JSON.parse(log.params[2] as string)).toEqual({ auditId: AUDIT, projectId: PROJECT, findingCount: 1 });
  });

  it('is idempotent: once the findings are accepted_risk they are no longer candidates and nothing is written', async () => {
    const m = setup([sup({ fingerprint: FP })], []); // second run: the status filter returns no rows
    await m.run();
    await m.run();
    expect(m.of('supp:event')).toHaveLength(0);
    expect(m.of('supp:update')).toHaveLength(0);
  });

  it('uses only bound parameters (no value interpolated into SQL text)', async () => {
    const m = setup(
      [sup({ fingerprint: FP, reason: "x'; DROP TABLE findings; --" })],
      [{ id: F1, fingerprint: FP, rule_id: 'r', status: 'open', file_path: 'a' }],
    );
    await m.run();
    for (const c of m.client.query.mock.calls) expect(c[0]).not.toContain('DROP TABLE');
  });
});
