// Jest. All collaborators are fakes; no audit is created, no queue is touched.
import { HttpException, NotFoundException } from '@nestjs/common';
import { MonitoringRescanProcessor } from './monitoring-rescan.processor';

const ORG = '11111111-1111-4111-8111-111111111111';
const SCHED = '22222222-2222-4222-8222-222222222222';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const USER = '44444444-4444-4444-8444-444444444444';
const SLOT = new Date('2026-06-10T03:00:00Z');
const NOW = new Date('2026-06-10T03:00:30Z');
const JOB = { scheduleId: SCHED, orgId: ORG, slotAt: SLOT.toISOString() };

const saved = process.env.MONITORING_ENABLED;
beforeEach(() => {
  process.env.MONITORING_ENABLED = 'true';
});
afterEach(() => {
  if (saved === undefined) delete process.env.MONITORING_ENABLED;
  else process.env.MONITORING_ENABLED = saved;
});

interface Opts {
  run?: { status?: string; paused?: boolean } | null;
  runsUsed?: number;
  runsPerMonth?: number;
  busy?: boolean;
  quotaBlocked?: boolean;
  startError?: Error;
}

function setup(o: Opts = {}) {
  const writes: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    writes.push({ sql, params });
    if (sql.includes('FROM monitoring_runs r JOIN monitoring_schedules s')) {
      if (o.run === null) return { rows: [] };
      return { rows: [{ run_id: 'run-1', status: o.run?.status ?? 'queued', project_id: PROJECT, profile: 'standard', paused: o.run?.paused ?? false, created_by: USER }] };
    }
    if (sql.includes('count(*) AS n FROM monitoring_runs')) return { rows: [{ n: String(o.runsUsed ?? 0) }] };
    if (sql.includes('FROM audits')) return { rows: o.busy ? [{}] : [] };
    return { rows: [], rowCount: 1 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const plans = {
    planForOrg: jest.fn(async () => ({ monitoringRunsPerMonth: o.runsPerMonth ?? 31 })),
    assertAuditRunAllowed: jest.fn(async () => {
      if (o.quotaBlocked) throw new HttpException('quota', 402);
    }),
  };
  const usage = { record: jest.fn(async () => true) };
  const starter = { start: jest.fn(async (_i: unknown) => { if (o.startError) throw o.startError; return { auditId: 'audit-1' }; }) };
  const proc = new MonitoringRescanProcessor(db as never, plans as never, usage as never, starter);
  const statusUpdates = () => writes.filter((w) => w.sql.includes('UPDATE monitoring_runs'));
  return { proc, starter, usage, plans, writes, statusUpdates };
}

describe('MonitoringRescanProcessor.handle', () => {
  it('happy path: marks started BEFORE creating the audit, then records the audit id and the informational meter', async () => {
    const { proc, starter, usage, statusUpdates } = setup();
    await expect(proc.handle(JOB, NOW)).resolves.toBe('started');
    expect(starter.start).toHaveBeenCalledWith({ orgId: ORG, userId: USER, projectId: PROJECT, profile: 'standard' });
    const ups = statusUpdates();
    expect(ups[0]!.sql).toContain("status = 'started'");
    expect(ups[1]!.sql).toContain('audit_id');
    expect(ups[1]!.params).toEqual(['run-1', 'audit-1']);
    expect(usage.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ meter: 'monitoring_run', quantity: 1, sourceId: 'run-1' }));
  });

  it('a redelivered job whose run is no longer queued does nothing (no second audit)', async () => {
    for (const status of ['started', 'skipped', 'failed']) {
      const { proc, starter } = setup({ run: { status } });
      await expect(proc.handle(JOB, NOW)).resolves.toBe('duplicate');
      expect(starter.start).not.toHaveBeenCalled();
    }
  });

  it('a deleted schedule/run is a quiet no-op', async () => {
    const { proc, starter } = setup({ run: null });
    await expect(proc.handle(JOB, NOW)).resolves.toBe('duplicate');
    expect(starter.start).not.toHaveBeenCalled();
  });

  it('paused schedule: skipped / paused, no audit', async () => {
    const { proc, starter, statusUpdates } = setup({ run: { paused: true } });
    await expect(proc.handle(JOB, NOW)).resolves.toBe('skipped');
    expect(statusUpdates()[0]!.params).toEqual(['run-1', 'paused']);
    expect(starter.start).not.toHaveBeenCalled();
  });

  it('feature flag off at run time: skipped / feature_disabled (recorded, not dropped)', async () => {
    delete process.env.MONITORING_ENABLED;
    const { proc, starter, statusUpdates } = setup();
    await expect(proc.handle(JOB, NOW)).resolves.toBe('skipped');
    expect(statusUpdates()[0]!.params).toEqual(['run-1', 'feature_disabled']);
    expect(starter.start).not.toHaveBeenCalled();
  });

  it('per-org monthly budget: at the limit the run is skipped / monthly_run_limit; one below still runs', async () => {
    const full = setup({ runsUsed: 31, runsPerMonth: 31 });
    await expect(full.proc.handle(JOB, NOW)).resolves.toBe('skipped');
    expect(full.statusUpdates()[0]!.params).toEqual(['run-1', 'monthly_run_limit']);
    expect(full.starter.start).not.toHaveBeenCalled();

    const ok = setup({ runsUsed: 30, runsPerMonth: 31 });
    await expect(ok.proc.handle(JOB, NOW)).resolves.toBe('started');
  });

  it('the month passed to the budget query is the UTC month of "now"', async () => {
    const { proc, writes } = setup();
    await proc.handle(JOB, new Date('2026-06-30T23:59:59Z'));
    const q = writes.find((w) => w.sql.includes('count(*) AS n FROM monitoring_runs'))!;
    expect(q.params).toEqual([ORG, '2026-06-01']);
  });

  it('billing hard cap reached: skipped / monthly_run_limit, no audit', async () => {
    const { proc, starter, statusUpdates } = setup({ quotaBlocked: true });
    await expect(proc.handle(JOB, NOW)).resolves.toBe('skipped');
    expect(statusUpdates()[0]!.params).toEqual(['run-1', 'monthly_run_limit']);
    expect(starter.start).not.toHaveBeenCalled();
  });

  it('an audit for this project is still running: skipped / previous_run_in_progress', async () => {
    const { proc, starter, statusUpdates } = setup({ busy: true });
    await expect(proc.handle(JOB, NOW)).resolves.toBe('skipped');
    expect(statusUpdates()[0]!.params).toEqual(['run-1', 'previous_run_in_progress']);
    expect(starter.start).not.toHaveBeenCalled();
  });

  it('nothing to scan (404 / 400 from the audit service): skipped / no_snapshot', async () => {
    const { proc, statusUpdates } = setup({ startError: new NotFoundException('x') });
    await expect(proc.handle(JOB, NOW)).resolves.toBe('skipped');
    expect(statusUpdates().at(-1)!.params).toEqual(['run-1', 'skipped', 'no_snapshot']);
  });

  it('any other start error: failed / start_failed, and no usage is metered', async () => {
    const { proc, usage, statusUpdates } = setup({ startError: new Error('boom') });
    await expect(proc.handle(JOB, NOW)).resolves.toBe('failed');
    expect(statusUpdates().at(-1)!.params).toEqual(['run-1', 'failed', 'start_failed']);
    expect(usage.record).not.toHaveBeenCalled();
  });

  it('an invalid slot timestamp fails closed without any database access', async () => {
    const { proc, writes } = setup();
    await expect(proc.handle({ ...JOB, slotAt: 'garbage' }, NOW)).resolves.toBe('failed');
    expect(writes).toHaveLength(0);
  });

  it('the audit is started as the schedule creator, never with ids taken from the job payload', async () => {
    const { proc, starter } = setup();
    await proc.handle({ ...JOB, projectId: 'attacker', userId: 'attacker' } as never, NOW);
    expect(starter.start).toHaveBeenCalledWith(expect.objectContaining({ userId: USER, projectId: PROJECT }));
  });
});
