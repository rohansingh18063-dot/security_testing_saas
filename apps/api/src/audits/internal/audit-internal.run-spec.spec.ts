import { AuditInternalService } from './audit-internal.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const SNAP = '33333333-3333-4333-8333-333333333333';

/** Scripted DbService: audit row (running), snapshot row, module rows. */
function makeService(snapshot: { object_key: string; history_object_key: string | null; history_commit_count: number | null }) {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('FROM audits WHERE id')) {
      return { rows: [{ id: AUDIT, status: 'running', cancel_requested: false, snapshot_id: SNAP, project_id: 'p' }] };
    }
    if (sql.includes('FROM snapshots')) return { rows: [snapshot] };
    if (sql.includes('FROM audit_modules')) return { rows: [{ module_id: '06' }] };
    return { rows: [] };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const events = { notify: jest.fn() };
  const svc = new AuditInternalService(db as never, events as never, {} as never);
  jest.spyOn(svc as unknown as { notifyAll: () => Promise<void> }, 'notifyAll').mockResolvedValue(undefined);
  return { svc, query };
}

describe('AuditInternalService.getRunSpec history fields', () => {
  const saved = process.env.GITHUB_HISTORY_MAX_COMMITS;
  afterEach(() => {
    if (saved === undefined) delete process.env.GITHUB_HISTORY_MAX_COMMITS;
    else process.env.GITHUB_HISTORY_MAX_COMMITS = saved;
  });

  it('ZIP snapshot: no history key, not truncated', async () => {
    const m = makeService({ object_key: 'k', history_object_key: null, history_commit_count: null });
    const spec = await m.svc.getRunSpec(ORG, AUDIT);
    expect(spec.historyObjectKey).toBeNull();
    expect(spec.historyTruncated).toBe(false);
  });

  it('GitHub snapshot: returns the bundle key; truncated only at or above the cap', async () => {
    delete process.env.GITHUB_HISTORY_MAX_COMMITS;
    const key = `tenants/${ORG}/snapshots/${SNAP}.history.bundle`;
    const below = await makeService({ object_key: 'k', history_object_key: key, history_commit_count: 19999 }).svc.getRunSpec(ORG, AUDIT);
    expect(below).toMatchObject({ historyObjectKey: key, historyTruncated: false });
    const at = await makeService({ object_key: 'k', history_object_key: key, history_commit_count: 20000 }).svc.getRunSpec(ORG, AUDIT);
    expect(at.historyTruncated).toBe(true);
  });

  it('honours a lower configured cap', async () => {
    process.env.GITHUB_HISTORY_MAX_COMMITS = '500';
    const m = makeService({ object_key: 'k', history_object_key: 'x', history_commit_count: 500 });
    expect((await m.svc.getRunSpec(ORG, AUDIT)).historyTruncated).toBe(true);
  });
});
