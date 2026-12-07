const publishMock = jest.fn().mockResolvedValue(1);
const disconnectMock = jest.fn();

jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    on: jest.fn(),
    publish: publishMock,
    disconnect: disconnectMock,
  })),
}));

import { AuditEventsService, sanitizePayload } from './audit-events.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '33333333-3333-4333-8333-333333333333';

function fakeClient(seq = 4) {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('FOR UPDATE')) return { rowCount: 1, rows: [{ id: AUDIT }] };
    return { rowCount: 1, rows: [{ seq }] };
  });
  return { query } as unknown as import('pg').PoolClient & { query: jest.Mock };
}

describe('AuditEventsService', () => {
  let svc: AuditEventsService;
  beforeEach(() => {
    jest.clearAllMocks();
    svc = new AuditEventsService({ get: () => 'redis://localhost:6379' } as never);
  });

  describe('append', () => {
    it('locks the audit row FOR UPDATE before inserting, then returns the next seq', async () => {
      const client = fakeClient(4);
      const out = await svc.append(client, { orgId: ORG, auditId: AUDIT, type: 'audit.started' });
      expect(out).toEqual({ seq: 4 });
      const sqls = client.query.mock.calls.map((c) => c[0] as string);
      expect(sqls[0]).toMatch(/FROM audits WHERE id = \$1 FOR UPDATE/);
      expect(sqls[1]).toMatch(/COALESCE\(MAX\(seq\), 0\) \+ 1/);
      expect(sqls[1]).toMatch(/INSERT INTO audit_events/);
    });

    it('does not publish to Redis (notify is the caller\'s job after commit)', async () => {
      await svc.append(fakeClient(), { orgId: ORG, auditId: AUDIT, type: 'audit.started' });
      expect(publishMock).not.toHaveBeenCalled();
    });

    it('rejects non-UUID ids without touching the database', async () => {
      const client = fakeClient();
      await expect(svc.append(client, { orgId: 'x', auditId: AUDIT, type: 'audit.started' })).rejects.toThrow(
        /orgId must be a UUID/,
      );
      await expect(svc.append(client, { orgId: ORG, auditId: "1' OR 1=1", type: 'audit.started' })).rejects.toThrow(
        /auditId must be a UUID/,
      );
      expect(client.query).not.toHaveBeenCalled();
    });

    it('fails when the audit is not visible to the tenant', async () => {
      const client = { query: jest.fn().mockResolvedValue({ rowCount: 0, rows: [] }) } as never;
      await expect(svc.append(client, { orgId: ORG, auditId: AUDIT, type: 'audit.started' })).rejects.toThrow(
        'audit not found',
      );
    });

    it('stores a truncated payload', async () => {
      const client = fakeClient();
      await svc.append(client, {
        orgId: ORG,
        auditId: AUDIT,
        type: 'module.error',
        payload: { errorMessage: 'x'.repeat(5000) },
      });
      const stored = JSON.parse(client.query.mock.calls[1][1][3]);
      expect(stored.errorMessage.length).toBeLessThan(600);
      expect(stored.errorMessage.endsWith('[truncated]')).toBe(true);
    });
  });

  describe('notify', () => {
    it('publishes the seq on the per-audit channel', async () => {
      await svc.notify(AUDIT, 7);
      expect(publishMock).toHaveBeenCalledWith(`audit-events:${AUDIT}`, '7');
    });

    it('validates the audit id and never throws on Redis failure', async () => {
      await expect(svc.notify('nope', 1)).rejects.toThrow(/UUID/);
      publishMock.mockRejectedValueOnce(new Error('down'));
      await expect(svc.notify(AUDIT, 1)).resolves.toBeUndefined();
    });
  });

  it('disconnects the publisher on destroy', async () => {
    await svc.onModuleDestroy();
    expect(disconnectMock).toHaveBeenCalled();
  });
});

describe('sanitizePayload', () => {
  it('redacts secret-looking keys, including nested ones', () => {
    const out = sanitizePayload({ ok: 1, workerToken: 'abc', nested: { password: 'p', fine: 'y' } });
    expect(out).toEqual({ ok: 1, workerToken: '[redacted]', nested: { password: '[redacted]', fine: 'y' } });
  });

  it('replaces a payload over 8 KiB with a marker', () => {
    const big: Record<string, unknown> = {};
    for (let i = 0; i < 100; i++) big[`k${i}`] = 'y'.repeat(400);
    expect(sanitizePayload(big)).toEqual({ truncated: true });
  });

  it('treats undefined as an empty object', () => {
    expect(sanitizePayload(undefined)).toEqual({});
  });
});
