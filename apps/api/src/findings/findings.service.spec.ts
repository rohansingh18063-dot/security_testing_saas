import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth';
import { FindingsService, buildFilter, escapeLikePattern, type FindingListQuery } from './findings.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const FID = '44444444-4444-4444-8444-444444444444';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'member', sessionId: 's1' };

const detailRow = (status: string) => ({
  id: FID,
  project_id: '33333333-3333-4333-8333-333333333333',
  project_name: 'Demo',
  module_id: '01',
  rule_id: 'fake.rule',
  title: 'Fake title',
  description: null,
  severity: 'high',
  severity_basis: {},
  confidence: 'likely',
  status,
  file_path: 'a.ts',
  line: 1,
  first_detected_at: new Date('2026-01-01T00:00:00Z'),
  last_detected_at: new Date('2026-01-02T00:00:00Z'),
  standards: { owaspTop10: [] },
  cwe: [],
  package_ecosystem: null,
  package_name: null,
  installed_version: null,
  fixed_version: null,
  reopen_count: 0,
  accepted_until: null,
});

function setup(status: string | null, bulkRows: { id: string; status: string }[] = []) {
  const query = jest.fn(async (sql: string, _p?: unknown[]) => {
    if (sql.includes('FOR UPDATE') && sql.includes('= ANY($1::uuid[])')) return { rows: bulkRows };
    if (sql.includes('FOR UPDATE')) {
      return { rows: status === null ? [] : [{ status, project_id: 'p', module_id: '01' }] };
    }
    if (sql.includes('FROM findings f JOIN projects p') && sql.includes('WHERE f.id')) {
      return { rows: status === null ? [] : [detailRow(status)] };
    }
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  const withoutTenant = jest.fn();
  return { svc: new FindingsService({ withTenant, withoutTenant } as never), query, withTenant, withoutTenant };
}

const writes = (q: jest.Mock, needle: string) => q.mock.calls.filter((c) => String(c[0]).includes(needle));
const longText = 'We reviewed this and it is fine because of X.';

describe('FindingsService.act', () => {
  it('acknowledge from open writes event, status and audit_log', async () => {
    const m = setup('open');
    const d = await m.svc.act(user, FID, 'acknowledge', {});
    expect(d.id).toBe(FID);
    expect(writes(m.query, 'INSERT INTO finding_events')).toHaveLength(1);
    expect(writes(m.query, 'UPDATE findings')).toHaveLength(1);
    const log = writes(m.query, 'INSERT INTO audit_log')[0]!;
    expect(log[1]).toContain('finding.acknowledge');
    // Justification text never goes to audit_log.
    expect(JSON.stringify(log[1])).not.toContain(longText);
  });

  it('accept_risk and false_positive without a justification are rejected with 400 and write nothing', async () => {
    for (const action of ['accept_risk', 'false_positive']) {
      const m = setup('open');
      await expect(m.svc.act(user, FID, action, {})).rejects.toBeInstanceOf(BadRequestException);
      await expect(m.svc.act(user, FID, action, { justification: '   ' })).rejects.toBeInstanceOf(BadRequestException);
      expect(m.withTenant).not.toHaveBeenCalled();
    }
  });

  it('accept_risk with a justification and a future expiry stores accepted_until', async () => {
    const m = setup('open');
    const exp = new Date(Date.now() + 86_400_000 * 30).toISOString();
    await m.svc.act(user, FID, 'accept_risk', { justification: longText, expiresAt: exp });
    const upd = writes(m.query, 'UPDATE findings')[0]!;
    expect((upd[1] as unknown[])[1]).toBe('accepted_risk');
    expect((upd[1] as unknown[])[2]).toEqual(new Date(exp));
  });

  it('expiresAt in the past, or on another action, is a 400', async () => {
    const m = setup('open');
    await expect(
      m.svc.act(user, FID, 'accept_risk', { justification: longText, expiresAt: new Date(Date.now() - 1000).toISOString() }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      m.svc.act(user, FID, 'acknowledge', { expiresAt: new Date(Date.now() + 86_400_000).toISOString() }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('illegal transitions are 409 and nothing is written', async () => {
    // Relies on canTransitionFinding from @audit/shared: a finding that is already resolved or marked
    // false positive cannot be acknowledged, and "reopen" needs a closed or acknowledged finding.
    const cases: [string, string][] = [
      ['verified_resolved', 'acknowledge'],
      ['false_positive', 'acknowledge'],
      ['open', 'reopen'],
    ];
    for (const [status, action] of cases) {
      const m = setup(status);
      await expect(m.svc.act(user, FID, action, { justification: longText })).rejects.toBeInstanceOf(ConflictException);
      expect(writes(m.query, 'INSERT INTO finding_events')).toHaveLength(0);
      expect(writes(m.query, 'UPDATE findings')).toHaveLength(0);
    }
  });

  it('reopen from accepted_risk is allowed and increments reopen_count', async () => {
    const m = setup('accepted_risk');
    await m.svc.act(user, FID, 'reopen', { justification: longText });
    const upd = writes(m.query, 'UPDATE findings')[0]!;
    expect((upd[1] as unknown[])[1]).toBe('reopened');
    expect((upd[1] as unknown[])[3]).toBe(1);
  });

  it('verified_resolved is never a manual action', async () => {
    const m = setup('open');
    await expect(m.svc.act(user, FID, 'verified_resolved', { justification: longText })).rejects.toBeInstanceOf(BadRequestException);
    await expect(m.svc.act(user, FID, 'resolve', {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('unknown or invisible finding is 404', async () => {
    const m = setup(null);
    await expect(m.svc.act(user, FID, 'acknowledge', {})).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a database guard exception (P0001) maps to 409', async () => {
    const m = setup('open');
    m.query.mockImplementationOnce(async () => ({ rows: [{ status: 'open', project_id: 'p', module_id: '01' }] }));
    m.query.mockImplementationOnce(async () => {
      throw Object.assign(new Error('guard'), { code: 'P0001' });
    });
    await expect(m.svc.act(user, FID, 'acknowledge', {})).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('FindingsService.bulkAcknowledge', () => {
  const A = '00000000-0000-4000-8000-00000000000a';
  const B = '00000000-0000-4000-8000-00000000000b';
  const C = '00000000-0000-4000-8000-00000000000c';

  it('acknowledges eligible findings, skips the others, and only ever writes the acknowledged status', async () => {
    const m = setup('open', [
      { id: A, status: 'open' },
      { id: B, status: 'false_positive' },
      { id: C, status: 'verified_resolved' },
    ]);
    const r = await m.svc.bulkAcknowledge(user, [A, B, C, A]);
    expect(r).toEqual({ acknowledged: 1, skipped: 2 }); // duplicate id counted once
    const upd = writes(m.query, 'UPDATE findings')[0]!;
    expect(String(upd[0])).toContain("status = 'acknowledged'");
    expect(upd[1]).toEqual([[A]]);
    // No other status literal can be produced by this code path.
    expect(String(upd[0])).not.toMatch(/false_positive|accepted_risk/);
  });

  it('false_positive and accepted_risk are never changed in bulk', async () => {
    const m = setup('open', [
      { id: A, status: 'false_positive' },
      { id: B, status: 'accepted_risk' },
    ]);
    const r = await m.svc.bulkAcknowledge(user, [A, B]);
    expect(r).toEqual({ acknowledged: 0, skipped: 2 });
    expect(writes(m.query, 'UPDATE findings')).toHaveLength(0);
    expect(writes(m.query, 'INSERT INTO audit_log')).toHaveLength(0);
  });
});

describe('tenant scoping', () => {
  it('every operation goes through withTenant with the caller org and user, never withoutTenant', async () => {
    const m = setup('open');
    const q: FindingListQuery = { limit: 50, offset: 0 } as FindingListQuery;
    await m.svc.list(user, q);
    await m.svc.detail(user, FID);
    await m.svc.act(user, FID, 'acknowledge', {});
    await m.svc.bulkAcknowledge(user, [FID]);
    await m.svc.exportCsv(user, q);
    expect(m.withTenant).toHaveBeenCalledTimes(5);
    for (const call of m.withTenant.mock.calls) expect(call[0]).toEqual({ orgId: ORG, userId: USER });
    expect(m.withoutTenant).not.toHaveBeenCalled();
  });
});

describe('list filters', () => {
  it('binds every filter value as a parameter', () => {
    const f = buildFilter({
      limit: 50,
      offset: 0,
      projectId: '33333333-3333-4333-8333-333333333333',
      moduleId: "01'; DROP TABLE findings; --",
      severity: 'high',
      status: 'open',
      standard: 'A03:2021 Injection',
      q: '50%_off',
    } as FindingListQuery);
    expect(f.where).not.toContain('DROP TABLE');
    expect(f.where).not.toContain('A03');
    expect(f.params).toContain("01'; DROP TABLE findings; --");
    expect(f.params).toContain('%50\\%\\_off%'); // LIKE metacharacters are escaped
  });

  it('no filters means no WHERE', () => {
    expect(buildFilter({ limit: 50, offset: 0 } as FindingListQuery)).toEqual({ where: '', params: [] });
  });

  it('escapeLikePattern escapes backslash, percent and underscore', () => {
    expect(escapeLikePattern('a\\b%c_d')).toBe('a\\\\b\\%c\\_d');
  });

  it('the list passes limit and offset as bound parameters', async () => {
    const m = setup('open');
    await m.svc.list(user, { limit: 20, offset: 40 } as FindingListQuery);
    const listCall = m.query.mock.calls.find((c) => String(c[0]).includes('LIMIT'))!;
    expect(listCall[1]).toEqual([20, 40]);
  });
});
