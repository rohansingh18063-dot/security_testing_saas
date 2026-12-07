// Jest. change-detector is mocked; the outbox is a fake that records what the hook asks it to write.
import { AuditNotifyHook } from './audit-notify.hook';
import * as detector from './change-detector';

jest.mock('./change-detector');

const ORG = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const AUDIT = '33333333-3333-4333-8333-333333333333';
const detect = detector.detectChanges as jest.MockedFunction<typeof detector.detectChanges>;

const withBase = { baselineAuditId: 'b', newCounts: { critical: 1, high: 0, medium: 0, low: 0, info: 0 }, criticalNew: [{ findingId: '44444444-4444-4444-8444-444444444444', ruleId: 'secrets.generic-api-key' }], regressedCount: 2 };

function setup(o: { destinations?: boolean; monitoring?: boolean } = {}) {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('FROM notification_destinations')) return { rows: o.destinations === false ? [] : [{}] };
    if (sql.includes('FROM monitoring_runs')) return { rows: o.monitoring ? [{}] : [] };
    return { rows: [] };
  });
  const emitted: { kind: string; dedupeKey: string; payload: Record<string, unknown> }[] = [];
  const outbox = {
    emit: jest.fn(async (_c: unknown, i: { kind: string; dedupeKey: string; buildPayload: (id: string) => Record<string, unknown> }) => {
      emitted.push({ kind: i.kind, dedupeKey: i.dedupeKey, payload: i.buildPayload('55555555-5555-4555-8555-555555555555') });
      return 'evt';
    }),
  };
  const registry = { register: jest.fn() };
  const hook = new AuditNotifyHook(registry as never, outbox as never);
  const ctx = (finalStatus: string) => ({ client: { query } as never, orgId: ORG, auditId: AUDIT, projectId: PROJECT, snapshotId: 's', finalStatus });
  return { hook, outbox, emitted, query, registry, ctx };
}

beforeEach(() => detect.mockReset());

describe('AuditNotifyHook', () => {
  it('registers itself at order 50, after findings promotion, checks/scores and billing', () => {
    const { hook, registry } = setup();
    hook.onModuleInit();
    expect(registry.register).toHaveBeenCalledWith(hook);
    expect(hook.order).toBe(50);
  });

  it('an org with no enabled destination costs ONE query: no comparison, no events', async () => {
    const { hook, query, outbox, ctx } = setup({ destinations: false });
    await hook.run(ctx('completed'));
    expect(query).toHaveBeenCalledTimes(1);
    expect(detect).not.toHaveBeenCalled();
    expect(outbox.emit).not.toHaveBeenCalled();
  });

  it('writes audit.finished + regression.detected + finding.critical_new with idempotent dedupe keys', async () => {
    detect.mockResolvedValue(withBase);
    const { hook, emitted, ctx } = setup();
    await hook.run(ctx('completed'));
    expect(emitted.map((e) => e.kind)).toEqual(['audit.finished', 'regression.detected', 'finding.critical_new']);
    expect(emitted.map((e) => e.dedupeKey)).toEqual([`audit.finished:${AUDIT}`, `regression.detected:${AUDIT}`, `finding.critical_new:${AUDIT}`]);
  });

  it('keeps the engine status verbatim and marks scheduler-started audits as trigger=monitoring', async () => {
    detect.mockResolvedValue(withBase);
    const mon = setup({ monitoring: true });
    await mon.hook.run(mon.ctx('completed_partial'));
    expect(mon.emitted[0]!.payload).toMatchObject({ auditStatus: 'completed_partial', trigger: 'monitoring' });
    const man = setup({ monitoring: false });
    await man.hook.run(man.ctx('completed'));
    expect(man.emitted[0]!.payload).toMatchObject({ trigger: 'manual' });
  });

  it('first audit: only audit.finished, and newFindings is null (unknown), not zero', async () => {
    detect.mockResolvedValue({ baselineAuditId: null, newCounts: null, criticalNew: [], regressedCount: 0 });
    const { hook, emitted, ctx } = setup();
    await hook.run(ctx('completed'));
    expect(emitted.map((e) => e.kind)).toEqual(['audit.finished']);
    expect(emitted[0]!.payload.newFindings).toBeNull();
  });

  it('a cancelled audit writes nothing', async () => {
    detect.mockResolvedValue(withBase);
    const { hook, outbox, ctx } = setup();
    await hook.run(ctx('cancelled'));
    expect(outbox.emit).not.toHaveBeenCalled();
  });

  it('the payloads carry no AI text and no finding titles/paths: only the allow-listed keys', async () => {
    detect.mockResolvedValue(withBase);
    const { hook, emitted, ctx } = setup();
    await hook.run(ctx('completed'));
    for (const e of emitted) {
      expect(Object.keys(e.payload).sort()).toEqual(
        ['auditId', 'auditStatus', 'createdAt', 'criticalFindings', 'id', 'kind', 'newFindings', 'orgId', 'projectId', 'regressedCount', 'trigger', 'url', 'version'].sort(),
      );
    }
  });
});
