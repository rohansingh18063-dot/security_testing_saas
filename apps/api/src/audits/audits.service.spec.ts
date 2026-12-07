import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { IMPLEMENTED_MODULES } from '@audit/shared';
import { AuditsService } from './audits.service';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PID = '33333333-3333-4333-8333-333333333333';
const SID = '44444444-4444-4444-8444-444444444444';
const AID = '55555555-5555-4555-8555-555555555555';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

type Script = Record<string, unknown[] | Error>;

const auditRow = (over: Record<string, unknown> = {}) => ({
  id: AID,
  project_id: PID,
  snapshot_id: SID,
  profile: 'quick',
  status: 'queued',
  cancel_requested: false,
  plan: { profile: 'quick', willRun: [], willNotRun: [] },
  created_at: new Date('2026-01-01T00:00:00Z'),
  started_at: null,
  finished_at: null,
  ...over,
});

// Fake DbService: `script` maps a SQL fragment to rows (first match wins); `log` records order.
function setup(script: Script, opts: { enqueueFails?: boolean } = {}) {
  const log: string[] = [];
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    log.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
    for (const [frag, out] of Object.entries(script)) {
      if (sql.includes(frag)) {
        if (out instanceof Error) throw out;
        return { rows: out };
      }
    }
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => {
    const r = await fn({ query });
    log.push('COMMIT');
    return r;
  });
  const append = jest.fn(async (_c: unknown, _e: unknown) => ({ seq: 1 }));
  const notify = jest.fn(async () => {
    log.push('notify');
  });
  const enqueueAuditRun = jest.fn(async () => {
    log.push('enqueue');
    if (opts.enqueueFails) throw new Error('redis down');
  });
  const svc = new AuditsService(
    { withTenant } as never,
    { append, notify } as never,
    { enqueueAuditRun } as never,
  );
  return { svc, query, withTenant, append, notify, enqueueAuditRun, log };
}

const projectOk = { 'FROM projects WHERE id': [{ last_snapshot_id: SID }] };

describe('AuditsService', () => {
  it('plan is 409 no_snapshot when the project has no snapshot', async () => {
    const m = setup({ 'FROM projects WHERE id': [{ last_snapshot_id: null }] });
    const p = m.svc.plan(user, { projectId: PID, profile: 'quick' });
    await expect(p).rejects.toBeInstanceOf(ConflictException);
    await expect(p).rejects.toMatchObject({ response: { code: 'no_snapshot' } });
  });

  it('plan is 404 when RLS hides the project (other org) or it is missing', async () => {
    const m = setup({});
    await expect(m.svc.plan(user, { projectId: PID, profile: 'quick' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('plan with a snapshot of another project is 404', async () => {
    const m = setup({ ...projectOk });
    await expect(
      m.svc.plan(user, { projectId: PID, snapshotId: SID, profile: 'quick' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('plan falls back to safe policy defaults when org_policies has no row', async () => {
    const m = setup({ ...projectOk });
    const plan = await m.svc.plan(user, { projectId: PID, profile: 'quick' });
    expect(plan.dataPolicy.llm).toBe('zdr_only');
    expect(plan.stack).toBeNull();
  });

  it('create records not-implemented modules as not_assessed and never as pending', async () => {
    const m = setup({
      ...projectOk,
      'INSERT INTO audits': [{ id: AID }],
      'FROM audits a WHERE': [auditRow()],
    });
    // 'deep' (not 'standard'): by phase 7 every standard module is implemented; 15 and 16 still are not.
    await m.svc.create(user, { projectId: PID, profile: 'deep' });
    const all = m.query.mock.calls.filter((c) => c[0].includes('INSERT INTO audit_modules'));
    expect(all.length).toBeGreaterThan(0);
    // Only implemented modules (IMPLEMENTED_MODULES, grew in phases 3-7) may be inserted as pending; all others are terminal at once.
    const pending = all.filter((c) => c[0].includes("'pending'"));
    expect(pending.every((c) => IMPLEMENTED_MODULES.includes((c[1] as unknown[])[2] as string))).toBe(true);
    const inserts = all.filter((c) => !c[0].includes("'pending'"));
    expect(inserts.length).toBeGreaterThan(0);
    for (const c of inserts) {
      expect(['not_assessed', 'not_applicable']).toContain((c[1] as unknown[])[3]);
      expect((c[1] as unknown[])[4]).toBeTruthy(); // reason_code copied from the plan
    }
    expect(inserts.some((c) => (c[1] as unknown[])[4] === 'module_not_implemented')).toBe(true);
  });

  it('create uses bound parameters and appends audit.queued in the same transaction', async () => {
    const m = setup({ ...projectOk, 'INSERT INTO audits': [{ id: AID }], 'FROM audits a WHERE': [auditRow()] });
    await m.svc.create(user, { projectId: PID, profile: 'quick' });
    const ins = m.query.mock.calls.find((c) => c[0].includes('INSERT INTO audits'))!;
    expect(ins[0]).not.toContain(ORG);
    expect((ins[1] as unknown[]).slice(0, 5)).toEqual([ORG, PID, SID, USER, 'quick']);
    expect(m.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: 'audit.queued', auditId: AID }));
  });

  it('create enqueues only after the transaction commits', async () => {
    const m = setup({ ...projectOk, 'INSERT INTO audits': [{ id: AID }], 'FROM audits a WHERE': [auditRow()] });
    await m.svc.create(user, { projectId: PID, profile: 'quick' });
    expect(m.log.indexOf('COMMIT')).toBeGreaterThan(-1);
    expect(m.log.indexOf('enqueue')).toBeGreaterThan(m.log.indexOf('COMMIT'));
    expect(m.log.indexOf('notify')).toBeGreaterThan(m.log.indexOf('COMMIT'));
    expect(m.enqueueAuditRun).toHaveBeenCalledWith({ auditId: AID, orgId: ORG });
  });

  it('create marks the audit failed and returns 503 when the enqueue fails', async () => {
    const m = setup(
      {
        ...projectOk,
        'INSERT INTO audits': [{ id: AID }],
        'FROM audits a WHERE': [auditRow()],
        'SELECT status FROM audits': [{ status: 'queued' }],
      },
      { enqueueFails: true },
    );
    await expect(m.svc.create(user, { projectId: PID, profile: 'quick' })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    const failed = m.query.mock.calls.find((c) => c[0].includes("SET status = 'failed'"));
    expect(failed).toBeDefined();
    expect(m.append).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ type: 'audit.failed' }));
  });

  it('cancel of a queued audit cancels pending modules and the audit at once', async () => {
    const m = setup({
      'SELECT status, cancel_requested': [{ status: 'queued', cancel_requested: false }],
      'FROM audits a WHERE': [auditRow({ status: 'cancelled' })],
    });
    const dto = await m.svc.cancel(user, AID);
    expect(m.query.mock.calls.some((c) => c[0].includes("UPDATE audits SET status = 'cancelled'"))).toBe(true);
    const types = m.append.mock.calls.map((c) => (c[1] as { type: string }).type);
    expect(types).toEqual(['audit.cancel_requested', 'audit.cancelled']);
    expect(dto.status).toBe('cancelled');
  });

  it('cancel of a running audit only sets the flag', async () => {
    const m = setup({
      'SELECT status, cancel_requested': [{ status: 'running', cancel_requested: false }],
      'FROM audits a WHERE': [auditRow({ status: 'running', cancel_requested: true })],
    });
    await m.svc.cancel(user, AID);
    expect(m.query.mock.calls.some((c) => c[0].includes("SET status = 'cancelled'"))).toBe(false);
    expect(m.append).toHaveBeenCalledTimes(1);
  });

  it('cancel is idempotent: terminal or already-requested audits are not written again', async () => {
    for (const row of [
      { status: 'completed', cancel_requested: false },
      { status: 'running', cancel_requested: true },
      { status: 'cancelled', cancel_requested: true },
    ]) {
      const m = setup({ 'SELECT status, cancel_requested': [row], 'FROM audits a WHERE': [auditRow(row)] });
      await m.svc.cancel(user, AID);
      expect(m.append).not.toHaveBeenCalled();
      expect(m.query.mock.calls.some((c) => /^\s*UPDATE/.test(c[0]))).toBe(false);
    }
  });

  it('cancel and get are 404 for an audit RLS hides', async () => {
    const m = setup({});
    await expect(m.svc.cancel(user, AID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(m.svc.get(user, AID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('list maps module counts with zeros for missing statuses', async () => {
    const m = setup({
      'FROM audits a': [
        {
          id: AID, project_id: PID, project_name: 'Shop', profile: 'quick', status: 'completed_partial',
          created_at: new Date('2026-01-01T00:00:00Z'), finished_at: null, counts: { not_assessed: 4 },
        },
      ],
    });
    const res = await m.svc.list(user, PID);
    expect(res.audits[0]!.moduleCounts).toMatchObject({ not_assessed: 4, completed: 0, pending: 0 });
    expect(m.query.mock.calls[0]![1]).toEqual([PID]);
  });

  it('every operation runs inside withTenant with the caller org and user', async () => {
    const m = setup({
      ...projectOk,
      'INSERT INTO audits': [{ id: AID }],
      'FROM audits a WHERE': [auditRow()],
      'SELECT status, cancel_requested': [{ status: 'running', cancel_requested: true }],
    });
    await m.svc.plan(user, { projectId: PID, profile: 'quick' });
    await m.svc.create(user, { projectId: PID, profile: 'quick' });
    await m.svc.get(user, AID);
    await m.svc.list(user);
    await m.svc.cancel(user, AID);
    await m.svc.detection(user, PID);
    expect(m.withTenant.mock.calls.length).toBeGreaterThanOrEqual(6);
    for (const c of m.withTenant.mock.calls) expect(c[0]).toEqual({ orgId: ORG, userId: USER });
  });
});
