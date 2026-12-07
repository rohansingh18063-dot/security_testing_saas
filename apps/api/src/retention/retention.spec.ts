import { RetentionSweeperService } from '../org-settings/retention-sweeper.service';
import {
  DEFAULT_RETENTION_CRON,
  RETENTION_SCHEDULER_ID,
  RetentionSchedulerService,
  isValidCron,
  type RetentionRuntime,
} from './retention-scheduler.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const ORG2 = '11111111-1111-4111-8111-111111111112';
const ORG3 = '11111111-1111-4111-8111-111111111113';

function sweeper(orgs: string[], sweepImpl?: (org: string) => Promise<string[]>) {
  const query = jest.fn(async (_sql: string, _p?: unknown[]) => ({ rows: orgs.map((org_id) => ({ org_id })) }));
  const db = { withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const svc = new RetentionSweeperService(db as never, {} as never, {} as never);
  const sweepOrg = jest.spyOn(svc, 'sweepOrg').mockImplementation(async (org: string) => (sweepImpl ? sweepImpl(org) : ['d']));
  return { svc, query, sweepOrg };
}

describe('RetentionSweeperService.sweepAll', () => {
  it('lists due orgs through the definer function (capped) and sweeps each org', async () => {
    const m = sweeper([ORG, ORG2]);
    const r = await m.svc.sweepAll({ maxOrgs: 7, maxProjectsPerOrg: 3 });
    expect(String(m.query.mock.calls[0]![0])).toContain('retention_list_due_orgs');
    expect(m.query.mock.calls[0]![1]).toEqual([7]);
    expect(m.sweepOrg).toHaveBeenCalledWith(ORG, 3);
    expect(m.sweepOrg).toHaveBeenCalledWith(ORG2, 3);
    expect(r).toMatchObject({ orgsListed: 2, orgsSwept: 2, orgsFailed: 0, deletionsRequested: 2, stoppedByTimeCap: false });
  });

  it('one org failing does not stop the others', async () => {
    const m = sweeper([ORG, ORG2, ORG3], async (org) => {
      if (org === ORG2) throw new Error('boom');
      return ['a', 'b'];
    });
    const r = await m.svc.sweepAll();
    expect(m.sweepOrg).toHaveBeenCalledTimes(3);
    expect(r).toMatchObject({ orgsSwept: 2, orgsFailed: 1, deletionsRequested: 4 });
  });

  it('stops at the time cap and says so', async () => {
    const m = sweeper([ORG, ORG2, ORG3]);
    let t = 0;
    const r = await m.svc.sweepAll({ maxRunMs: 1000, now: () => (t += 600) });
    expect(r.stoppedByTimeCap).toBe(true);
    expect(m.sweepOrg.mock.calls.length).toBeLessThan(3);
  });

  it('nothing due: no org is swept', async () => {
    const m = sweeper([]);
    expect(await m.svc.sweepAll()).toMatchObject({ orgsListed: 0, orgsSwept: 0 });
    expect(m.sweepOrg).not.toHaveBeenCalled();
  });

  it('never throws when the listing fails', async () => {
    const db = { withoutTenant: jest.fn(async () => Promise.reject(new Error('db down'))) };
    const svc = new RetentionSweeperService(db as never, {} as never, {} as never);
    await expect(svc.sweepAll()).resolves.toMatchObject({ orgsListed: 0 });
  });
});

describe('RetentionSweeperService.sweepOrg', () => {
  function orgSetup(days: number | null) {
    const query = jest.fn(async (sql: string, _p?: unknown[]) => {
      if (sql.includes('FROM org_policies')) return { rows: days === null ? [] : [{ source_retention_days: days }] };
      if (sql.includes('WITH src')) return { rows: [{ project_id: 'p1' }, { project_id: 'p2' }] };
      return { rows: [] };
    });
    const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
    const insertSystemRequest = jest.fn(async (_c: unknown, _o: string, p: string) => `del-${p}`);
    const queue = { enqueueDeletion: jest.fn(async () => undefined) };
    const svc = new RetentionSweeperService(db as never, queue as never, { insertSystemRequest } as never);
    return { svc, query, queue, insertSystemRequest };
  }
  const dueCall = (m: ReturnType<typeof orgSetup>) => m.query.mock.calls.find((c) => String(c[0]).includes('WITH src'))!;

  it('retention days > 0: threshold in seconds and the per-org project cap are passed', async () => {
    const m = orgSetup(30);
    const ids = await m.svc.sweepOrg(ORG, 5);
    expect(dueCall(m)[1]).toEqual([ORG, 30 * 86400, 5]);
    expect(ids).toEqual(['del-p1', 'del-p2']);
    expect(m.queue.enqueueDeletion).toHaveBeenCalledTimes(2);
  });

  it('retention days = 0: safety net with a one hour threshold instead of skipping the org', async () => {
    const m = orgSetup(0);
    await m.svc.sweepOrg(ORG);
    expect(dueCall(m)[1]).toEqual([ORG, 3600, 50]);
  });

  it('a failed enqueue for one deletion does not stop the next', async () => {
    const m = orgSetup(30);
    m.queue.enqueueDeletion.mockRejectedValueOnce(new Error('redis'));
    const ids = await m.svc.sweepOrg(ORG);
    expect(m.queue.enqueueDeletion).toHaveBeenCalledTimes(2);
    expect(ids).toHaveLength(2);
  });
});

describe('RetentionSchedulerService', () => {
  function rt() {
    const queue = { upsertJobScheduler: jest.fn(async () => ({})), close: jest.fn(async () => undefined) };
    const worker = { close: jest.fn(async () => undefined) };
    let processor: (() => Promise<unknown>) | undefined;
    const runtime: RetentionRuntime = {
      createQueue: () => queue,
      createWorker: (p) => {
        processor = p;
        return worker;
      },
      close: jest.fn(),
    };
    return { queue, worker, runtime, run: () => processor!() };
  }
  const sw = { sweepAll: jest.fn(async () => ({ orgsListed: 0 })) };
  const cfg = { get: () => 'redis://unused' };
  afterEach(() => {
    delete process.env.RETENTION_SWEEP_CRON;
    delete process.env.RETENTION_SWEEP_ENABLED;
  });

  it('upserts one repeatable scheduler with a fixed id (idempotent across restarts) and the default cron', async () => {
    const m = rt();
    const s = new RetentionSchedulerService(sw as never, cfg as never, m.runtime);
    expect(await s.start()).toBe(true);
    expect(m.queue.upsertJobScheduler).toHaveBeenCalledWith(
      RETENTION_SCHEDULER_ID,
      { pattern: DEFAULT_RETENTION_CRON, tz: 'UTC' },
      { name: 'retention-sweep' },
    );
  });

  it('honours RETENTION_SWEEP_CRON and falls back on a bad value', async () => {
    process.env.RETENTION_SWEEP_CRON = '0 */6 * * *';
    const a = rt();
    await new RetentionSchedulerService(sw as never, cfg as never, a.runtime).start();
    expect((a.queue.upsertJobScheduler.mock.calls[0] as unknown[])[1]).toMatchObject({ pattern: '0 */6 * * *' });
    process.env.RETENTION_SWEEP_CRON = 'rm -rf /';
    const b = rt();
    await new RetentionSchedulerService(sw as never, cfg as never, b.runtime).start();
    expect((b.queue.upsertJobScheduler.mock.calls[0] as unknown[])[1]).toMatchObject({ pattern: DEFAULT_RETENTION_CRON });
    expect(isValidCron('rm -rf /')).toBe(false);
  });

  it('the job processor runs the sweep', async () => {
    const m = rt();
    await new RetentionSchedulerService(sw as never, cfg as never, m.runtime).start();
    await m.run();
    expect(sw.sweepAll).toHaveBeenCalledTimes(1);
  });

  it('does not schedule in NODE_ENV=test; a Redis failure is logged, not thrown', async () => {
    const m = rt();
    await new RetentionSchedulerService(sw as never, cfg as never, m.runtime).onModuleInit();
    expect(m.queue.upsertJobScheduler).not.toHaveBeenCalled();
    m.queue.upsertJobScheduler.mockRejectedValueOnce(new Error('redis down'));
    expect(await new RetentionSchedulerService(sw as never, cfg as never, m.runtime).start()).toBe(false);
  });
});
