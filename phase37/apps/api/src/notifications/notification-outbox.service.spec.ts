// Jest. Fake pg client; the ON CONFLICT behaviour is simulated by a Set of dedupe keys.
import { UnsafePayloadError, buildWebhookPayload } from './payload-builder';
import { NotificationOutboxService } from './notification-outbox.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';

function fake() {
  const seen = new Set<string>();
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('INSERT INTO notification_events')) {
      const key = `${params[1]}|${params[6]}`;
      if (seen.has(key)) return { rows: [], rowCount: 0 };
      seen.add(key);
      return { rows: [{ id: params[0] }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  });
  return { client: { query } as never, calls };
}

const input = (over: Partial<Parameters<NotificationOutboxService['emit']>[1]> = {}) => ({
  orgId: ORG,
  kind: 'audit.finished' as const,
  projectId: null,
  auditId: AUDIT,
  dedupeKey: `audit.finished:${AUDIT}`,
  buildPayload: (eventId: string) =>
    buildWebhookPayload({
      eventId, kind: 'audit.finished', createdAt: new Date('2026-06-10T00:00:00Z'), orgId: ORG, projectId: null, auditId: AUDIT,
      trigger: 'manual', auditStatus: 'completed', newFindings: null, criticalFindings: [], regressedCount: 0, appBaseUrl: null,
    }),
  ...over,
});

describe('NotificationOutboxService.emit', () => {
  it('writes the event and one delivery fan-out on the caller client, with bound parameters only', async () => {
    const f = fake();
    const id = await new NotificationOutboxService().emit(f.client, input());
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(f.calls.map((c) => /INSERT INTO (\w+)/.exec(c.sql)![1])).toEqual(['notification_events', 'notification_deliveries']);
    for (const c of f.calls) expect(c.sql).not.toContain(ORG);
  });

  it('a replay with the same dedupe key creates NOTHING (no second event, no deliveries)', async () => {
    const f = fake();
    const svc = new NotificationOutboxService();
    expect(await svc.emit(f.client, input())).not.toBeNull();
    const before = f.calls.length;
    expect(await svc.emit(f.client, input())).toBeNull();
    // only the (conflicting) event insert ran on the replay
    expect(f.calls.length - before).toBe(1);
  });

  it('refuses to store a payload that looks like it carries a credential', async () => {
    const f = fake();
    const bad = input({
      buildPayload: (eventId) => ({ ...input().buildPayload(eventId), criticalFindings: [{ findingId: eventId, ruleId: 'ghp_' + 'a'.repeat(36) }] }),
    });
    await expect(new NotificationOutboxService().emit(f.client, bad)).rejects.toBeInstanceOf(UnsafePayloadError);
    expect(f.calls).toHaveLength(0);
  });

  it('a test event targets one destination only; ordinary events fan out by subscription', async () => {
    const f = fake();
    const svc = new NotificationOutboxService();
    await svc.emit(f.client, input({ dedupeKey: 'a' }));
    await svc.emit(f.client, input({ dedupeKey: 'b', onlyDestinationId: '33333333-3333-4333-8333-333333333333' }));
    const fanouts = f.calls.filter((c) => c.sql.includes('INSERT INTO notification_deliveries'));
    expect(fanouts[0]!.params[3]).toBeNull();
    expect(fanouts[1]!.params[3]).toBe('33333333-3333-4333-8333-333333333333');
  });
});
