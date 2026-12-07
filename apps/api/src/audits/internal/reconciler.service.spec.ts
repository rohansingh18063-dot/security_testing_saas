import { ReconcilerService } from './reconciler.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const AUDIT_2 = '33333333-3333-4333-8333-333333333333';

function make(stale: unknown[], overdue: unknown[]) {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('audit_find_stale_modules')) return { rows: stale };
    if (sql.includes('audit_find_overdue_audits')) return { rows: overdue };
    return { rows: [] };
  });
  const db = { withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const audits = {
    failStaleModule: jest.fn().mockResolvedValue(true),
    expireOverdueAudit: jest.fn().mockResolvedValue(true),
  };
  const svc = new ReconcilerService(db as never, audits as never);
  return { svc, db, query, audits };
}

describe('ReconcilerService', () => {
  const originalEnv = { node: process.env.NODE_ENV, hb: process.env.HEARTBEAT_TIMEOUT_SECONDS };
  afterEach(() => {
    process.env.NODE_ENV = originalEnv.node;
    if (originalEnv.hb === undefined) delete process.env.HEARTBEAT_TIMEOUT_SECONDS;
    else process.env.HEARTBEAT_TIMEOUT_SECONDS = originalEnv.hb;
    jest.useRealTimers();
  });

  it('applies each stale module and overdue audit for its own org', async () => {
    const m = make(
      [{ org_id: ORG, audit_id: AUDIT, module_id: '06' }],
      [{ org_id: ORG, audit_id: AUDIT_2 }],
    );
    await m.svc.tick();
    expect(m.audits.failStaleModule).toHaveBeenCalledWith(ORG, AUDIT, '06');
    expect(m.audits.expireOverdueAudit).toHaveBeenCalledWith(ORG, AUDIT_2);
  });

  it('passes HEARTBEAT_TIMEOUT_SECONDS (default 60) to the stale scan', async () => {
    delete process.env.HEARTBEAT_TIMEOUT_SECONDS;
    const a = make([], []);
    await a.svc.tick();
    expect(a.query).toHaveBeenCalledWith(expect.stringContaining('audit_find_stale_modules'), [60]);

    process.env.HEARTBEAT_TIMEOUT_SECONDS = '120';
    const b = make([], []);
    await b.svc.tick();
    expect(b.query).toHaveBeenCalledWith(expect.stringContaining('audit_find_stale_modules'), [120]);
  });

  it('never throws: one failing row does not stop the others', async () => {
    const m = make(
      [
        { org_id: ORG, audit_id: AUDIT, module_id: '06' },
        { org_id: ORG, audit_id: AUDIT_2, module_id: '05' },
      ],
      [],
    );
    m.audits.failStaleModule.mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce(true);
    await expect(m.svc.tick()).resolves.toBeUndefined();
    expect(m.audits.failStaleModule).toHaveBeenCalledTimes(2);
  });

  it('never throws when the cross-tenant scan itself fails', async () => {
    const m = make([], []);
    m.db.withoutTenant.mockRejectedValueOnce(new Error('connection refused'));
    await expect(m.svc.tick()).resolves.toBeUndefined();
    expect(m.audits.failStaleModule).not.toHaveBeenCalled();
  });

  it('does not start the timer when NODE_ENV=test', () => {
    process.env.NODE_ENV = 'test';
    jest.useFakeTimers();
    const m = make([], []);
    m.svc.onModuleInit();
    jest.advanceTimersByTime(120_000);
    expect(m.db.withoutTenant).not.toHaveBeenCalled();
  });

  it('starts a 30 s interval outside test and clears it on destroy', () => {
    process.env.NODE_ENV = 'production';
    jest.useFakeTimers();
    const m = make([], []);
    m.svc.onModuleInit();
    jest.advanceTimersByTime(30_000);
    expect(m.db.withoutTenant).toHaveBeenCalledTimes(1);
    m.svc.onModuleDestroy();
    jest.advanceTimersByTime(120_000);
    expect(m.db.withoutTenant).toHaveBeenCalledTimes(1);
  });
});
