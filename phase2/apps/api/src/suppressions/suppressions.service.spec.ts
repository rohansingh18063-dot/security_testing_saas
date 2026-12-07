import { ConflictException, NotFoundException } from '@nestjs/common';
import { MAX_ACTIVE_SUPPRESSIONS_PER_PROJECT } from '@audit/shared';
import { SuppressionsService, toSuppressionDto } from './suppressions.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '44444444-4444-4444-8444-444444444444';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const FINDING = '77777777-7777-4777-8777-777777777771';
const SID = '88888888-8888-4888-8888-888888888881';
const FP = 'a'.repeat(64);
const user = { orgId: ORG, userId: USER, role: 'member', sessionId: 's' } as never;

const row = (over: Record<string, unknown> = {}) => ({
  id: SID,
  project_id: PROJECT,
  project_name: 'Demo',
  scope: 'finding',
  fingerprint: FP,
  rule_id: null,
  path_glob: null,
  reason: 'Accepted until replaced',
  expires_at: null,
  created_by: USER,
  created_at: new Date('2026-01-01T00:00:00Z'),
  ...over,
});

interface Script {
  finding?: { project_id: string; fingerprint: string } | null;
  projectExists?: boolean;
  activeCount?: number;
  updateRows?: { project_id: string }[];
  existsAfterFailedUpdate?: boolean;
  loaded?: unknown;
}

function setup(s: Script = {}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('FROM findings WHERE id')) return { rows: s.finding ? [s.finding] : [], rowCount: s.finding ? 1 : 0 };
    if (sql.includes('FROM projects WHERE id')) return { rows: [], rowCount: s.projectExists === false ? 0 : 1 };
    if (sql.includes('count(*)')) return { rows: [{ n: s.activeCount ?? 0 }], rowCount: 1 };
    if (sql.includes('INSERT INTO suppressions')) return { rows: [{ id: SID }], rowCount: 1 };
    if (sql.includes('UPDATE suppressions')) return { rows: s.updateRows ?? [], rowCount: (s.updateRows ?? []).length };
    if (sql.includes('UPDATE findings')) return { rows: [], rowCount: 2 };
    if (sql.includes('SELECT 1 FROM suppressions')) return { rows: [], rowCount: s.existsAfterFailedUpdate ? 1 : 0 };
    if (sql.includes('FROM suppressions s JOIN')) return { rows: [s.loaded ?? row()], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  return { svc: new SuppressionsService(db as never), db, calls };
}

describe('toSuppressionDto', () => {
  it('computes status when read: expired once expires_at has passed', () => {
    expect(toSuppressionDto(row({ expires_at: new Date('2026-02-01') }) as never, Date.parse('2026-03-01')).status).toBe('expired');
    expect(toSuppressionDto(row({ expires_at: new Date('2026-02-01') }) as never, Date.parse('2026-01-15')).status).toBe('active');
    expect(toSuppressionDto(row() as never).status).toBe('active');
  });
});

describe('SuppressionsService.create', () => {
  it('runs in withTenant, takes created_by from the session and writes an audit row without the reason', async () => {
    const m = setup();
    const dto = await m.svc.create(user, { scope: 'finding', projectId: PROJECT, fingerprint: FP, reason: 'Accepted until replaced' });
    expect(m.db.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
    const ins = m.calls.find((c) => c.sql.includes('INSERT INTO suppressions'))!;
    expect(ins.params).toEqual([ORG, PROJECT, 'finding', FP, null, null, 'Accepted until replaced', null, USER]);
    const log = m.calls.find((c) => c.sql.includes('INSERT INTO audit_log'))!;
    expect(log.params[2]).toBe('suppression.create');
    expect(log.params[4] as string).not.toContain('Accepted until replaced');
    expect(dto.id).toBe(SID);
  });

  it('resolves findingId to project and fingerprint; ignores any client-supplied fingerprint source', async () => {
    const m = setup({ finding: { project_id: PROJECT, fingerprint: FP } });
    await m.svc.create(user, { scope: 'finding', findingId: FINDING, reason: 'Accepted until replaced' });
    const ins = m.calls.find((c) => c.sql.includes('INSERT INTO suppressions'))!;
    expect(ins.params.slice(1, 4)).toEqual([PROJECT, 'finding', FP]);
  });

  it('a finding that is not visible (other org or missing) is a 404', async () => {
    const m = setup({ finding: null });
    await expect(m.svc.create(user, { scope: 'finding', findingId: FINDING, reason: 'Accepted until replaced' })).rejects.toBeInstanceOf(NotFoundException);
    expect(m.calls.some((c) => c.sql.includes('INSERT INTO suppressions'))).toBe(false);
  });

  it('a project that is not visible or archived is a 404', async () => {
    const m = setup({ projectExists: false });
    await expect(m.svc.create(user, { scope: 'finding', projectId: PROJECT, fingerprint: FP, reason: 'Accepted until replaced' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses more than the active cap per project (409)', async () => {
    const m = setup({ activeCount: MAX_ACTIVE_SUPPRESSIONS_PER_PROJECT });
    await expect(m.svc.create(user, { scope: 'finding', projectId: PROJECT, fingerprint: FP, reason: 'Accepted until replaced' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('stores rule, glob and expiry only for rule_in_path', async () => {
    const m = setup();
    const exp = new Date(Date.now() + 86_400_000).toISOString();
    await m.svc.create(user, { scope: 'rule_in_path', projectId: PROJECT, ruleId: 'r1', pathGlob: 'tests/**', reason: 'Fixtures only here', expiresAt: exp });
    const ins = m.calls.find((c) => c.sql.includes('INSERT INTO suppressions'))!;
    expect(ins.params).toEqual([ORG, PROJECT, 'rule_in_path', null, 'r1', 'tests/**', 'Fixtures only here', exp, USER]);
  });
});

describe('SuppressionsService.expire', () => {
  it('ends the suppression (expires_at = now), never deletes, and schedules reopening of what it accepted', async () => {
    const m = setup({ updateRows: [{ project_id: PROJECT }] });
    await m.svc.expire(user, SID);
    expect(m.calls.some((c) => /DELETE/i.test(c.sql))).toBe(false);
    const upd = m.calls.find((c) => c.sql.includes('UPDATE suppressions'))!;
    expect(upd.sql).toMatch(/SET expires_at = now\(\)/);
    expect(upd.sql).toMatch(/expires_at IS NULL OR expires_at > now\(\)/);
    const reopen = m.calls.find((c) => c.sql.includes('UPDATE findings'))!;
    expect(reopen.params).toEqual([SID, PROJECT]);
    expect(reopen.sql).toMatch(/ORDER BY e\.id DESC LIMIT 1/); // only where the LATEST accept event is this suppression's
    expect(m.calls.find((c) => c.sql.includes('INSERT INTO audit_log'))!.params[2]).toBe('suppression.expire');
  });

  it('unknown or invisible id is 404; an already ended one is 409', async () => {
    await expect(setup({ updateRows: [], existsAfterFailedUpdate: false }).svc.expire(user, SID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ updateRows: [], existsAfterFailedUpdate: true }).svc.expire(user, SID)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('SuppressionsService.list', () => {
  it('filters by an optional project with a bound parameter', async () => {
    const m = setup();
    const r = await m.svc.list(user, PROJECT);
    expect(m.calls[0]!.params).toEqual([PROJECT]);
    expect(m.calls[0]!.sql).not.toContain(PROJECT);
    expect(r.suppressions).toHaveLength(1);
  });
});
