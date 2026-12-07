import { EventEmitter } from 'events';

// One shared fake subscriber per test; tests trigger notifications through it.
let subscriber: EventEmitter & { subscribe: jest.Mock; disconnect: jest.Mock };
jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => {
    const e = new EventEmitter() as EventEmitter & { subscribe: jest.Mock; disconnect: jest.Mock };
    e.subscribe = jest.fn().mockResolvedValue(1);
    e.disconnect = jest.fn();
    subscriber = e;
    return e;
  }),
}));

import { HttpException, NotFoundException } from '@nestjs/common';
import { AuditEventsController } from './audit-events.controller';
import { SSE_MAX_CONNECTIONS_PER_USER } from './audit-events.types';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '44444444-4444-4444-8444-444444444444';
const AUDIT = '33333333-3333-4333-8333-333333333333';
const user = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's' } as never;

type Row = { seq: number; type: string; payload: object; created_at: string };
const row = (seq: number, type: string): Row => ({ seq, type, payload: {}, created_at: '2026-01-01T00:00:00.000Z' });

/** Fake DbService backed by an in-memory event list; records the `seq > $2` cursor it was asked for. */
function makeDb(opts: { auditExists: boolean; events: Row[] }) {
  const cursors: number[] = [];
  const db = {
    withTenant: jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) =>
      fn({
        query: jest.fn(async (sql: string, params: unknown[]) => {
          if (sql.includes('FROM audits')) {
            return { rowCount: opts.auditExists ? 1 : 0, rows: [] };
          }
          const after = params[1] as number;
          cursors.push(after);
          const rows = opts.events.filter((e) => e.seq > after);
          return { rowCount: rows.length, rows };
        }),
      }),
    ),
  };
  return { db, cursors };
}

function makeRes() {
  const res = new EventEmitter() as EventEmitter & Record<string, unknown>;
  const chunks: string[] = [];
  const headers: Record<string, string> = {};
  res.writableEnded = false;
  res.status = jest.fn();
  res.setHeader = jest.fn((k: string, v: string) => {
    headers[k] = v;
  });
  res.flushHeaders = jest.fn();
  res.write = jest.fn((s: string) => {
    chunks.push(s);
    return true;
  });
  res.end = jest.fn(() => {
    res.writableEnded = true;
  });
  return { res: res as never, chunks, headers, raw: res };
}

function makeController(db: unknown) {
  return new AuditEventsController(db as never, { get: () => 'redis://localhost:6379' } as never);
}

describe('AuditEventsController', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sets SSE headers and replays only events after Last-Event-ID, in order', async () => {
    const { db, cursors } = makeDb({
      auditExists: true,
      events: [row(1, 'audit.queued'), row(2, 'audit.started'), row(3, 'module.started'), row(4, 'module.completed')],
    });
    const ctrl = makeController(db);
    const { res, chunks, headers } = makeRes();
    await ctrl.stream(AUDIT, undefined, '2', user, res);
    expect(headers['Content-Type']).toBe('text/event-stream');
    expect(headers['Cache-Control']).toBe('no-cache');
    expect(headers['X-Accel-Buffering']).toBe('no');
    expect(cursors[0]).toBe(2);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatch(/^id: 3\nevent: module\.started\ndata: \{.*\}\n\n$/);
    expect(chunks[1]).toMatch(/^id: 4\nevent: module\.completed\n/);
    ctrl.onModuleDestroy();
  });

  it('falls back to ?after when no Last-Event-ID header is sent, and ignores garbage', async () => {
    const a = makeDb({ auditExists: true, events: [row(1, 'audit.queued'), row(2, 'audit.started')] });
    await makeController(a.db).stream(AUDIT, '1', undefined, user, makeRes().res);
    expect(a.cursors[0]).toBe(1);

    const b = makeDb({ auditExists: true, events: [] });
    await makeController(b.db).stream(AUDIT, 'abc', undefined, user, makeRes().res);
    expect(b.cursors[0]).toBe(0);
  });

  it('throws 404 for a foreign or missing audit and opens no Redis connection', async () => {
    subscriber = undefined as never; // forget the subscriber created by earlier tests
    const { db } = makeDb({ auditExists: false, events: [] });
    const { res, chunks } = makeRes();
    await expect(makeController(db).stream(AUDIT, undefined, undefined, user, res)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(chunks).toHaveLength(0);
    expect(subscriber).toBeUndefined();
  });

  it('throws 404 for a malformed id without querying', async () => {
    const { db } = makeDb({ auditExists: true, events: [] });
    await expect(makeController(db).stream('not-a-uuid', undefined, undefined, user, makeRes().res)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.withTenant).not.toHaveBeenCalled();
  });

  it('closes the stream right after a terminal event and releases the subscriber', async () => {
    const { db } = makeDb({
      auditExists: true,
      events: [row(1, 'audit.queued'), row(2, 'audit.completed'), row(3, 'module.started')],
    });
    const { res, chunks, raw } = makeRes();
    await makeController(db).stream(AUDIT, undefined, undefined, user, res);
    expect(chunks).toHaveLength(2); // nothing written after the terminal frame
    expect(chunks[1]).toMatch(/event: audit\.completed/);
    expect(raw.end).toHaveBeenCalled();
    expect(subscriber.disconnect).toHaveBeenCalled();
  });

  it('streams a live event on notification, then closes on the terminal one', async () => {
    const events: Row[] = [row(1, 'audit.queued')];
    const { db } = makeDb({ auditExists: true, events });
    const { res, chunks, raw } = makeRes();
    await makeController(db).stream(AUDIT, undefined, undefined, user, res);
    expect(chunks).toHaveLength(1);
    expect(raw.end).not.toHaveBeenCalled();

    events.push(row(2, 'audit.cancelled'));
    subscriber.emit('message', `audit-events:${AUDIT}`, '2');
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(chunks[1]).toMatch(/^id: 2\nevent: audit\.cancelled/);
    expect(raw.end).toHaveBeenCalled();
  });

  it('cleans up the subscriber when the client disconnects', async () => {
    const { db } = makeDb({ auditExists: true, events: [row(1, 'audit.queued')] });
    const { res, raw } = makeRes();
    await makeController(db).stream(AUDIT, undefined, undefined, user, res);
    raw.emit('close');
    expect(subscriber.disconnect).toHaveBeenCalled();
  });

  it('refuses the 11th concurrent stream for one user with 429 and frees a slot on close', async () => {
    const { db } = makeDb({ auditExists: true, events: [] });
    const ctrl = makeController(db);
    const responses = [];
    for (let i = 0; i < SSE_MAX_CONNECTIONS_PER_USER; i++) {
      const r = makeRes();
      await ctrl.stream(AUDIT, undefined, undefined, user, r.res);
      responses.push(r);
    }
    const extra = makeRes();
    const err = await ctrl.stream(AUDIT, undefined, undefined, user, extra.res).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(429);

    responses[0]!.raw.emit('close');
    await expect(ctrl.stream(AUDIT, undefined, undefined, user, makeRes().res)).resolves.toBeUndefined();
    ctrl.onModuleDestroy();
  });

  it('ends all open streams on module destroy', async () => {
    const { db } = makeDb({ auditExists: true, events: [] });
    const ctrl = makeController(db);
    const a = makeRes();
    const b = makeRes();
    await ctrl.stream(AUDIT, undefined, undefined, user, a.res);
    await ctrl.stream(AUDIT, undefined, undefined, user, b.res);
    ctrl.onModuleDestroy();
    expect(a.raw.end).toHaveBeenCalled();
    expect(b.raw.end).toHaveBeenCalled();
  });
});
