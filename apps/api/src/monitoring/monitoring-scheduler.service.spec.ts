// Jest. DbService and the queue are fakes. MONITORING_ENABLED is restored after each test.
import { MonitoringSchedulerService } from './monitoring-scheduler.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const SCHED = '22222222-2222-4222-8222-222222222222';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const SLOT = new Date('2026-06-10T03:00:00Z');
const NOW = new Date('2026-06-10T03:00:20Z');

const saved = process.env.MONITORING_ENABLED;
afterEach(() => {
  if (saved === undefined) delete process.env.MONITORING_ENABLED;
  else process.env.MONITORING_ENABLED = saved;
});

function setup(opts: { schedule?: { cron: string; project_id: string; paused: boolean } | null; conflict?: boolean; enqueueFails?: boolean; claimed?: unknown[] } = {}) {
  const writes: { sql: string; params: unknown[] }[] = [];
  const tenantQuery = jest.fn(async (sql: string, params: unknown[] = []) => {
    writes.push({ sql, params });
    if (sql.includes('FROM monitoring_schedules')) {
      const s = opts.schedule === undefined ? { cron: '0 3 * * *', project_id: PROJECT, paused: false } : opts.schedule;
      return { rows: s ? [s] : [] };
    }
    if (sql.includes('INSERT INTO monitoring_runs')) return { rows: opts.conflict ? [] : [{ id: 'run-1' }] };
    return { rows: [], rowCount: 1 };
  });
  const claim = jest.fn(async () => ({ rows: opts.claimed ?? [{ schedule_id: SCHED, org_id: ORG, slot_at: SLOT }] }));
  const db = {
    withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query: tenantQuery })),
    withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn({ query: claim })),
  };
  const queue = { enqueue: jest.fn(async (_j: unknown) => { if (opts.enqueueFails) throw new Error('redis down'); }) };
  return { svc: new MonitoringSchedulerService(db as never, queue as never), db, queue, claim, writes };
}

describe('MonitoringSchedulerService.tick', () => {
  it('does NOTHING while MONITORING_ENABLED is off: no claim, no run, no job (due schedules stay due)', async () => {
    delete process.env.MONITORING_ENABLED;
    const { svc, db, queue } = setup();
    await expect(svc.tick(NOW)).resolves.toBe(0);
    expect(db.withoutTenant).not.toHaveBeenCalled();
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('enabled: records the run for the claimed slot, advances next_run_at past now, then queues the job', async () => {
    process.env.MONITORING_ENABLED = 'true';
    const { svc, queue, writes } = setup();
    await expect(svc.tick(NOW)).resolves.toBe(1);

    const advance = writes.find((w) => w.sql.includes('UPDATE monitoring_schedules'))!;
    expect((advance.params[1] as Date).toISOString()).toBe('2026-06-11T03:00:00.000Z'); // first slot AFTER now
    expect(advance.params[2]).toEqual(NOW);
    const run = writes.find((w) => w.sql.includes('INSERT INTO monitoring_runs'))!;
    expect(run.params).toEqual([ORG, SCHED, PROJECT, SLOT]);
    expect(queue.enqueue).toHaveBeenCalledWith({ scheduleId: SCHED, orgId: ORG, slotAt: SLOT.toISOString() });
  });

  it('does not back-fill: after a long outage the next slot is after now, and only ONE job is queued', async () => {
    process.env.MONITORING_ENABLED = 'true';
    const longAgo = new Date('2026-06-01T03:00:00Z');
    const { svc, queue, writes } = setup({ claimed: [{ schedule_id: SCHED, org_id: ORG, slot_at: longAgo }] });
    await svc.tick(NOW);
    expect(queue.enqueue).toHaveBeenCalledTimes(1);
    const advance = writes.find((w) => w.sql.includes('UPDATE monitoring_schedules'))!;
    expect((advance.params[1] as Date).getTime()).toBeGreaterThan(NOW.getTime());
  });

  it('a slot that was already planned (unique conflict) queues nothing', async () => {
    process.env.MONITORING_ENABLED = 'true';
    const { svc, queue } = setup({ conflict: true });
    await expect(svc.tick(NOW)).resolves.toBe(0);
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('a schedule paused after it was claimed only advances; no run, no job', async () => {
    process.env.MONITORING_ENABLED = 'true';
    const { svc, queue, writes } = setup({ schedule: { cron: '0 3 * * *', project_id: PROJECT, paused: true } });
    await expect(svc.tick(NOW)).resolves.toBe(0);
    expect(writes.some((w) => w.sql.includes('INSERT INTO monitoring_runs'))).toBe(false);
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('a schedule deleted after the claim is skipped quietly', async () => {
    process.env.MONITORING_ENABLED = 'true';
    const { svc, queue } = setup({ schedule: null });
    await expect(svc.tick(NOW)).resolves.toBe(0);
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it('if the queue is down the run is marked failed/start_failed (visible), and the tick does not throw', async () => {
    process.env.MONITORING_ENABLED = 'true';
    const { svc, writes } = setup({ enqueueFails: true });
    await expect(svc.tick(NOW)).resolves.toBe(0);
    const fail = writes.find((w) => w.sql.includes("status = 'failed'"))!;
    expect(fail.sql).toContain("skip_reason = 'start_failed'");
    expect(fail.params).toEqual(['run-1']);
  });

  it('a never-firing cron parks the schedule a year ahead instead of looping', async () => {
    process.env.MONITORING_ENABLED = 'true';
    const { svc, writes } = setup({ schedule: { cron: '0 0 31 2 *', project_id: PROJECT, paused: false } });
    await svc.tick(NOW);
    const advance = writes.find((w) => w.sql.includes('UPDATE monitoring_schedules'))!;
    expect((advance.params[1] as Date).getTime()).toBeGreaterThanOrEqual(NOW.getTime() + 364 * 86_400_000);
  });

  it('uses bound parameters only', async () => {
    process.env.MONITORING_ENABLED = 'true';
    const { svc, writes } = setup();
    await svc.tick(NOW);
    for (const w of writes) {
      expect(w.sql).not.toContain(ORG);
      expect(w.sql).not.toContain(SCHED);
    }
  });
});
