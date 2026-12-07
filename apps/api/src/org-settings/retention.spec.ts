import { ENQUEUE_DELAY_MS, SourceRetentionZeroHook } from './source-retention-zero.hook';
import { SourceDeletionService, SYSTEM_USER_ID } from './source-deletion.service';
import type { AuditFinishContext } from '../audits/finish-hooks/audit-finish-hook';

const ORG = '11111111-1111-4111-8111-111111111111';
const ORG2 = '11111111-1111-4111-8111-111111111112';
const PID = '33333333-3333-4333-8333-333333333333';
const PID2 = '33333333-3333-4333-8333-333333333334';
const AID = '55555555-5555-4555-8555-555555555555';
const DID = '44444444-4444-4444-8444-444444444444';

/** Fake pg client for the system deletion row insert. */
function deletionClient(o: { projectExists?: boolean; conflict?: boolean } = {}) {
  return {
    query: jest.fn(async (sql: string, _p?: unknown[]) => {
      if (sql.includes('FROM projects')) return { rows: o.projectExists === false ? [] : [{ '?column?': 1 }] };
      if (sql.includes('INSERT INTO source_deletions')) return { rows: o.conflict ? [] : [{ id: DID }] };
      return { rows: [] };
    }),
  };
}

function deletionService(client: ReturnType<typeof deletionClient>, enqueueFails = false) {
  const withTenant = jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn(client));
  const queue = {
    enqueueDeletion: jest.fn(async () => {
      if (enqueueFails) throw new Error('redis down');
    }),
  };
  return { svc: new SourceDeletionService({ withTenant } as never, queue as never), withTenant, queue };
}

describe('SourceDeletionService.requestSystemDeletion', () => {
  it('creates the row (requested_by NULL, system audit entry) and enqueues the delete job', async () => {
    const c = deletionClient();
    const m = deletionService(c);
    expect(await m.svc.requestSystemDeletion(ORG, PID, 'retention')).toBe(DID);
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: SYSTEM_USER_ID }, expect.any(Function));
    expect(m.queue.enqueueDeletion).toHaveBeenCalledWith({ deletionId: DID, orgId: ORG, projectId: PID });
    const log = c.query.mock.calls.find((x) => String(x[0]).includes('INSERT INTO audit_log'))!;
    expect(String(log[0])).toContain("'system'");
    expect(JSON.parse((log[1] as string[])[2]!)).toEqual({ deletionId: DID, reason: 'retention' });
  });

  it('returns null and enqueues nothing when a deletion is already open (unique index conflict)', async () => {
    const m = deletionService(deletionClient({ conflict: true }));
    expect(await m.svc.requestSystemDeletion(ORG, PID, 'retention')).toBeNull();
    expect(m.queue.enqueueDeletion).not.toHaveBeenCalled();
  });

  it('returns null for an unknown project', async () => {
    const m = deletionService(deletionClient({ projectExists: false }));
    expect(await m.svc.requestSystemDeletion(ORG, PID, 'retention')).toBeNull();
  });

  it('a failed enqueue marks the row failed instead of leaving it queued', async () => {
    const c = deletionClient();
    const m = deletionService(c, true);
    await m.svc.requestSystemDeletion(ORG, PID, 'retention');
    expect(c.query.mock.calls.some((x) => String(x[0]).includes("SET status = 'failed'"))).toBe(true);
  });
});

describe('SourceRetentionZeroHook', () => {
  function setup(o: { days?: number | null; hasSource?: boolean; otherActive?: boolean; conflict?: boolean } = {}) {
    const query = jest.fn(async (sql: string, _p?: unknown[]) => {
      if (sql.includes('FROM org_policies')) {
        return { rows: o.days === null ? [] : [{ source_retention_days: o.days ?? 0 }] };
      }
      if (sql.includes('has_source')) {
        return { rows: [{ has_source: o.hasSource ?? true, other_active: o.otherActive ?? false }] };
      }
      return { rows: [] };
    });
    const deletions = {
      insertSystemRequest: jest.fn(async (..._a: unknown[]) => (o.conflict ? null : DID)),
      enqueueSystem: jest.fn(async (..._a: unknown[]) => undefined),
    };
    const registry = { register: jest.fn() };
    const hook = new SourceRetentionZeroHook(registry as never, deletions as never);
    const ctx = (finalStatus: string): AuditFinishContext => ({
      client: { query } as never,
      orgId: ORG,
      auditId: AID,
      projectId: PID,
      snapshotId: '66666666-6666-4666-8666-666666666666',
      finalStatus,
    });
    return { hook, deletions, registry, ctx, query };
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('registers itself as order 30, name source-retention-zero', () => {
    const m = setup();
    m.hook.onModuleInit();
    expect(m.registry.register).toHaveBeenCalledWith(m.hook);
    expect(m.hook.order).toBe(30);
    expect(m.hook.name).toBe('source-retention-zero');
  });

  it.each(['completed', 'completed_partial'])(
    'retention 0 and %s: creates the row on ctx.client, enqueues after commit',
    async (st) => {
      const m = setup();
      const ctx = m.ctx(st);
      await m.hook.run(ctx);
      expect(m.deletions.insertSystemRequest).toHaveBeenCalledWith(ctx.client, ORG, PID, 'retention_zero');
      expect(m.deletions.enqueueSystem).not.toHaveBeenCalled();
      jest.advanceTimersByTime(ENQUEUE_DELAY_MS + 1);
      expect(m.deletions.enqueueSystem).toHaveBeenCalledWith(ORG, PID, DID);
    },
  );

  it.each(['failed', 'cancelled'])('%s audit: source is kept, no query at all', async (st) => {
    const m = setup();
    await m.hook.run(m.ctx(st));
    expect(m.query).not.toHaveBeenCalled();
    expect(m.deletions.insertSystemRequest).not.toHaveBeenCalled();
  });

  it.each([30, 7])('retention %i days: does nothing (the age sweep handles it)', async (days) => {
    const m = setup({ days });
    await m.hook.run(m.ctx('completed'));
    expect(m.deletions.insertSystemRequest).not.toHaveBeenCalled();
  });

  it('no policy row (default 30): does nothing', async () => {
    const m = setup({ days: null });
    await m.hook.run(m.ctx('completed'));
    expect(m.deletions.insertSystemRequest).not.toHaveBeenCalled();
  });

  it('no undeleted source left, or another audit still active: skipped', async () => {
    for (const o of [{ hasSource: false }, { otherActive: true }]) {
      const m = setup(o);
      await m.hook.run(m.ctx('completed'));
      expect(m.deletions.insertSystemRequest).not.toHaveBeenCalled();
    }
  });

  it('already open deletion (null from insert): idempotent, nothing enqueued', async () => {
    const m = setup({ conflict: true });
    await m.hook.run(m.ctx('completed'));
    jest.advanceTimersByTime(ENQUEUE_DELAY_MS + 1);
    expect(m.deletions.enqueueSystem).not.toHaveBeenCalled();
  });
});
