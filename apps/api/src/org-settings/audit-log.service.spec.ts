import { BadRequestException } from '@nestjs/common';
import type { AuthUser } from '../auth';
import { AuditLogService, parseAuditLogQuery, summarize } from './audit-log.service';
import { csvCell } from './settings-csv';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'member', sessionId: 's1' };

function setup(rows: unknown[]) {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('count(*)')) return { rows: [{ n: String(rows.length) }] };
    if (sql.includes('FROM audit_log')) return { rows };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new AuditLogService({ withTenant } as never), query };
}

const row = (over: Record<string, unknown> = {}) => ({
  id: '55555555-5555-4555-8555-555555555555',
  created_at: new Date('2026-01-02T03:04:05Z'),
  action: 'policy.updated',
  actor_user_id: USER,
  resource_type: 'org_policy',
  resource_id: null,
  ...over,
});

describe('audit log CSV', () => {
  it.each(['=1+1', '+SUM(A1)', '-2', '@cmd', '\tx', '\rx'])('prefixes a formula cell %j with an apostrophe', (v) => {
    expect(csvCell(v).replace(/^"/, '').startsWith("'")).toBe(true);
  });

  it('quotes cells with commas, quotes and newlines (RFC 4180)', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('l1\nl2')).toBe('"l1\nl2"');
  });

  it('exports with CRLF, a header, neutralised hostile values, and logs the export', async () => {
    const m = setup([row({ action: '=HYPERLINK("http://x")', resource_type: '@evil' })]);
    const csv = await m.svc.exportCsv(user, parseAuditLogQuery({}));
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('id,at,action,actor_user_id,target_type,target_id,summary');
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(lines[1]).toContain(",'@evil,");
    expect(csv.endsWith('\r\n')).toBe(true);
    const log = m.query.mock.calls.find((c) => (c[0] as string).includes('INSERT INTO audit_log'))!;
    expect(log[0]).toContain("'audit_log.exported'");
  });

  it('never selects metadata, ip or user_agent', async () => {
    const m = setup([row()]);
    await m.svc.list(user, parseAuditLogQuery({}));
    for (const c of m.query.mock.calls) {
      const sql = c[0] as string;
      expect(sql).not.toMatch(/metadata|\bip\b|user_agent/);
    }
  });
});

describe('audit log list', () => {
  it('maps rows to entries with a summary built from action and target only', async () => {
    const m = setup([row()]);
    const r = await m.svc.list(user, parseAuditLogQuery({ limit: '10' }));
    expect(r.total).toBe(1);
    expect(r.entries[0]).toEqual({
      id: '55555555-5555-4555-8555-555555555555',
      at: '2026-01-02T03:04:05.000Z',
      action: 'policy.updated',
      actorUserId: USER,
      targetType: 'org_policy',
      targetId: null,
      summary: 'policy updated (org policy)',
    });
    expect(summarize('finding.accept_risk', null)).toBe('finding accept risk');
  });

  it('binds filters as parameters', async () => {
    const m = setup([]);
    await m.svc.list(user, parseAuditLogQuery({ action: 'policy.updated', from: '2026-01-01', to: '2026-01-31' }));
    const rowsCall = m.query.mock.calls.find((c) => (c[0] as string).includes('ORDER BY'))!;
    expect((rowsCall as unknown[])[1]).toEqual([ORG, 'policy.updated', '2026-01-01', '2026-01-31']);
    expect(rowsCall[0]).not.toContain('policy.updated');
  });

  it.each([{ limit: '0' }, { limit: '1000' }, { offset: '-1' }, { action: "x'; DROP TABLE audit_log" }, { from: 'yesterday' }])(
    'rejects invalid query %j with 400',
    (q) => {
      expect(() => parseAuditLogQuery(q)).toThrow(BadRequestException);
    },
  );
});
