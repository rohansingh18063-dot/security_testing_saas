// Jest. DbService and PlanService are fakes.
import { MonitoringService } from './monitoring.service';

const USER = { userId: '11111111-1111-4111-8111-111111111111', orgId: '22222222-2222-4222-8222-222222222222', role: 'owner', sessionId: 's' } as const;
const PROJECT = '33333333-3333-4333-8333-333333333333';
const SCHED = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-06-10T00:00:00Z');

const FREE = { maxMonitoringSchedules: 1, monitoringMinIntervalMin: 1440, monitoringRunsPerMonth: 31 };

function row(over: Record<string, unknown> = {}) {
  return { id: SCHED, project_id: PROJECT, cron: '0 3 * * *', profile: 'standard', paused: false, next_run_at: new Date('2026-06-10T03:00:00Z'), last_run_at: null, created_at: NOW, ...over };
}

function setup(o: { projectExists?: boolean; count?: number; plan?: typeof FREE; conflict?: boolean; current?: ReturnType<typeof row> | null } = {}) {
  const writes: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    writes.push({ sql, params });
    if (sql.includes('FROM projects')) return { rows: o.projectExists === false ? [] : [{}] };
    if (sql.includes('count(*) AS n FROM monitoring_schedules')) return { rows: [{ n: String(o.count ?? 0) }] };
    if (sql.includes('INSERT INTO monitoring_schedules')) return { rows: o.conflict ? [] : [row({ cron: params[2], profile: params[3], next_run_at: params[4] })] };
    if (sql.includes('FOR UPDATE')) return { rows: o.current === null ? [] : [o.current ?? row()] };
    if (sql.includes('UPDATE monitoring_schedules')) return { rows: [row({ cron: params[2] ?? '0 3 * * *', paused: params[2] === true || params[2] === false ? params[2] : false, next_run_at: params.at(-1) })], rowCount: 1 };
    if (sql.includes('DELETE FROM monitoring_schedules')) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const plans = { planForOrg: jest.fn(async () => o.plan ?? FREE) };
  return { svc: new MonitoringService(db as never, plans as never), writes, query };
}

describe('MonitoringService.create', () => {
  it('creates a schedule for the caller\'s org with the first run time computed server-side', async () => {
    const { svc, writes } = setup();
    const dto = await svc.create(USER as never, { projectId: PROJECT, cron: '0 3 * * *', profile: 'standard' }, NOW);
    expect(dto.nextRunAt).toBe('2026-06-10T03:00:00.000Z');
    const ins = writes.find((w) => w.sql.includes('INSERT INTO monitoring_schedules'))!;
    expect(ins.params.slice(0, 4)).toEqual([USER.orgId, PROJECT, '0 3 * * *', 'standard']);
    expect(ins.params[5]).toBe(USER.userId); // created_by comes from the session
    expect(writes.some((w) => w.sql.includes('INSERT INTO audit_log'))).toBe(true);
  });

  it('refuses beyond the plan\'s schedule count (400 schedule_limit_reached)', async () => {
    const { svc } = setup({ count: 1 });
    await expect(svc.create(USER as never, { projectId: PROJECT, cron: '0 3 * * *', profile: 'quick' }, NOW)).rejects.toMatchObject({ status: 400 });
  });

  it('refuses an interval shorter than the plan allows', async () => {
    const { svc } = setup();
    await expect(svc.create(USER as never, { projectId: PROJECT, cron: '0 */6 * * *', profile: 'quick' }, NOW)).rejects.toMatchObject({ status: 400 });
  });

  it('unknown or foreign project: 404 (RLS makes them look the same)', async () => {
    const { svc } = setup({ projectExists: false });
    await expect(svc.create(USER as never, { projectId: PROJECT, cron: '0 3 * * *', profile: 'quick' }, NOW)).rejects.toMatchObject({ status: 404 });
  });

  it('a second schedule for the same project is a 409', async () => {
    const { svc } = setup({ conflict: true, plan: { ...FREE, maxMonitoringSchedules: 5 } });
    await expect(svc.create(USER as never, { projectId: PROJECT, cron: '0 3 * * *', profile: 'quick' }, NOW)).rejects.toMatchObject({ status: 409 });
  });

  it.each([
    [{}],
    [{ projectId: 'not-a-uuid', cron: '0 3 * * *', profile: 'quick' }],
    [{ projectId: PROJECT, cron: '0 3 * * *', profile: 'custom' }], // custom needs a module list a schedule cannot carry
    [{ projectId: PROJECT, cron: '0 3 * * *', profile: 'quick', extra: 1 }],
    [{ projectId: PROJECT, cron: '* * *', profile: 'quick' }],
  ])('rejects invalid body %j with 400 before any query', async (body) => {
    const { svc, query } = setup();
    await expect(svc.create(USER as never, body, NOW)).rejects.toMatchObject({ status: 400 });
    expect(query).not.toHaveBeenCalled();
  });
});

describe('MonitoringService pause / resume', () => {
  it('pause keeps next_run_at and sets paused', async () => {
    const { svc, writes } = setup();
    await svc.pause(USER as never, SCHED);
    const up = writes.find((w) => w.sql.includes('UPDATE monitoring_schedules'))!;
    expect(up.params[2]).toBe(true);
    expect((up.params[3] as Date).toISOString()).toBe('2026-06-10T03:00:00.000Z');
  });

  it('resume recomputes from NOW: a schedule paused for weeks does not catch up', async () => {
    const stale = row({ paused: true, next_run_at: new Date('2026-05-01T03:00:00Z') });
    const { svc, writes } = setup({ current: stale });
    const later = new Date('2026-06-10T10:00:00Z');
    await svc.resume(USER as never, SCHED, later);
    const up = writes.find((w) => w.sql.includes('UPDATE monitoring_schedules'))!;
    expect(up.params[2]).toBe(false);
    expect((up.params[3] as Date).toISOString()).toBe('2026-06-11T03:00:00.000Z');
  });

  it('resume re-checks the plan: a downgrade while paused can make the schedule invalid', async () => {
    const { svc } = setup({ current: row({ paused: true, cron: '0 */6 * * *' }) });
    await expect(svc.resume(USER as never, SCHED, NOW)).rejects.toMatchObject({ status: 400 });
  });

  it('unknown schedule: 404', async () => {
    const { svc } = setup({ current: null });
    await expect(svc.pause(USER as never, SCHED)).rejects.toMatchObject({ status: 404 });
  });
});

describe('MonitoringService.update / remove', () => {
  it('changing the cron re-validates and recomputes next_run_at; changing only the profile keeps it', async () => {
    const a = setup();
    await a.svc.update(USER as never, SCHED, { cron: '0 5 * * *' }, NOW);
    const up = a.writes.find((w) => w.sql.includes('UPDATE monitoring_schedules'))!;
    expect(up.params[2]).toBe('0 5 * * *');
    expect((up.params[4] as Date).toISOString()).toBe('2026-06-10T05:00:00.000Z');

    const b = setup();
    await b.svc.update(USER as never, SCHED, { profile: 'deep' }, NOW);
    const up2 = b.writes.find((w) => w.sql.includes('UPDATE monitoring_schedules'))!;
    expect((up2.params[4] as Date).toISOString()).toBe('2026-06-10T03:00:00.000Z');
  });

  it('an empty update is a 400; remove of a missing schedule is a 404', async () => {
    await expect(setup().svc.update(USER as never, SCHED, {}, NOW)).rejects.toMatchObject({ status: 400 });
    const { svc, query } = setup();
    query.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    await expect(svc.remove(USER as never, SCHED)).rejects.toMatchObject({ status: 404 });
  });
});
