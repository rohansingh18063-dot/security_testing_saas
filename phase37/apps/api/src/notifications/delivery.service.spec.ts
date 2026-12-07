// Jest. DbService, HTTP client, email adapter and clock are fakes: nothing real is contacted.
import { randomBytes } from 'node:crypto';
import { WebhookPayloadSchema, type WebhookPayload } from '@audit/shared';
import { DeliveryService } from './delivery.service';
import type { EmailAdapter } from './email.adapter';
import { SecretBox } from './secret-box';
import type { WebhookHttpClient, WebhookSendResult } from './webhook-http.client';
import { verifyWebhookSignature } from './webhook-signing';

const ORG = '11111111-1111-4111-8111-111111111111';
const DELIVERY = '22222222-2222-4222-8222-222222222222';
const DEST = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-06-10T12:00:00Z');

const KEY = randomBytes(32).toString('base64');
const box = new SecretBox(() => KEY);
const SECRET = 'adwh_FAKE_TEST_SECRET_NOT_REAL_000000000000';

const payload: WebhookPayload = WebhookPayloadSchema.parse({
  version: 1,
  id: '44444444-4444-4444-8444-444444444444',
  kind: 'audit.finished',
  createdAt: NOW.toISOString(),
  orgId: ORG,
  projectId: null,
  auditId: '55555555-5555-4555-8555-555555555555',
  trigger: 'manual',
  auditStatus: 'completed',
  newFindings: null,
  criticalFindings: [],
  regressedCount: 0,
  url: null,
});

function row(over: Record<string, unknown> = {}) {
  return {
    delivery_status: 'pending',
    attempts: 0,
    event_id: payload.id,
    event_kind: 'audit.finished',
    payload,
    dest_id: DEST,
    dest_kind: 'webhook',
    url: 'https://hooks.example.test/in',
    email_address: null,
    secret_ciphertext: box.encrypt(SECRET, DEST),
    enabled: true,
    verified_at: null,
    ...over,
  };
}

function setup(loaded: Record<string, unknown> | null, sendResult: WebhookSendResult = { kind: 'response', status: 200 }) {
  const writes: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.trimStart().startsWith('SELECT')) return { rows: loaded ? [loaded] : [] };
    writes.push({ sql, params });
    return { rows: [], rowCount: 1 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const post = jest.fn(async (_req: unknown) => sendResult);
  const http: WebhookHttpClient = { post };
  const send = jest.fn(async (_msg: unknown): Promise<'sent' | 'not_configured'> => 'sent');
  const email: EmailAdapter = { send };
  const svc = new DeliveryService(db as never, box, http, email);
  return { svc, post, send, writes };
}

const deliveryUpdate = (w: { sql: string; params: unknown[] }[]) => w.find((x) => x.sql.includes('UPDATE notification_deliveries'))!;
const destUpdate = (w: { sql: string; params: unknown[] }[]) => w.find((x) => x.sql.includes('UPDATE notification_destinations'));

describe('DeliveryService: webhooks', () => {
  it('signs with the DECRYPTED secret, sends the stored payload, and the secret is not in the request', async () => {
    const { svc, post } = setup(row());
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('delivered');
    const req = post.mock.calls[0]![0] as { url: string; body: string; headers: Record<string, string>; timeoutMs: number };
    expect(req.url).toBe('https://hooks.example.test/in');
    expect(JSON.parse(req.body)).toEqual(payload);
    expect(verifyWebhookSignature(SECRET, req.body, req.headers['x-audit-signature'], Math.floor(NOW.getTime() / 1000))).toBe(true);
    expect(req.headers['x-audit-event']).toBe('audit.finished');
    expect(req.headers['x-audit-delivery']).toBe(DELIVERY);
    expect(req.body).not.toContain(SECRET);
    expect(JSON.stringify(req.headers)).not.toContain(SECRET);
    expect(req.timeoutMs).toBe(10_000);
  });

  it('success marks delivered and resets the failure counter', async () => {
    const { svc, writes } = setup(row());
    await svc.processDelivery(ORG, DELIVERY, NOW);
    expect(deliveryUpdate(writes).params.slice(1, 5)).toEqual(['delivered', NOW, 200, null]);
    expect(destUpdate(writes)!.sql).toContain('consecutive_failures = 0');
  });

  it('a 503 stays pending with the first backoff and counts as a failed attempt', async () => {
    const { svc, writes } = setup(row(), { kind: 'response', status: 503 });
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('pending');
    const p = deliveryUpdate(writes).params;
    expect(p[1]).toBe('pending');
    expect(p[4]).toBe('http_5xx');
    const retryAt = p[5] as Date;
    const delay = (retryAt.getTime() - NOW.getTime()) / 1000;
    expect(delay).toBeGreaterThanOrEqual(54);
    expect(delay).toBeLessThanOrEqual(66);
    expect(destUpdate(writes)!.sql).toContain('consecutive_failures + 1');
  });

  it('a 404 fails permanently (no retry time beyond now)', async () => {
    const { svc, writes } = setup(row(), { kind: 'response', status: 404 });
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('failed');
    expect(deliveryUpdate(writes).params[5]).toEqual(NOW);
  });

  it('the 6th failed attempt gives up', async () => {
    const { svc } = setup(row({ attempts: 5 }), { kind: 'timeout' });
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('failed');
  });

  it('a blocked (private) target fails and switches the destination off as unsafe_target', async () => {
    const { svc, writes } = setup(row(), { kind: 'blocked' });
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('failed');
    const d = destUpdate(writes)!;
    expect(d.params).toEqual([DEST, 25, 'unsafe_target']);
  });

  it('a secret that cannot be decrypted (wrong destination binding) fails without any request', async () => {
    const { svc, post, writes } = setup(row({ secret_ciphertext: box.encrypt(SECRET, '99999999-9999-4999-8999-999999999999') }));
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('failed');
    expect(post).not.toHaveBeenCalled();
    expect(deliveryUpdate(writes).params[4]).toBe('decrypt_failed');
  });

  it('a stored payload that fails the safety check is never sent', async () => {
    const tainted = { ...payload, criticalFindings: [{ findingId: payload.id, ruleId: 'AKIAABCDEFGHIJKLMNOP' }] };
    const { svc, post, writes } = setup(row({ payload: tainted }));
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('failed');
    expect(post).not.toHaveBeenCalled();
    expect(deliveryUpdate(writes).params[4]).toBe('unsafe_payload');
  });

  it('a payload with unknown keys (outbox tampering) is refused by the strict schema', async () => {
    const { svc, post } = setup(row({ payload: { ...payload, filePath: 'src/x.ts' } }));
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('failed');
    expect(post).not.toHaveBeenCalled();
  });

  it('a disabled destination is skipped without a request', async () => {
    const { svc, post, writes } = setup(row({ enabled: false }));
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('skipped');
    expect(post).not.toHaveBeenCalled();
    expect(deliveryUpdate(writes).params[4]).toBe('destination_disabled');
  });

  it('a delivery that is gone or already finished is not sent again', async () => {
    const a = setup(null);
    await expect(a.svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('gone');
    const b = setup(row({ delivery_status: 'delivered' }));
    await expect(b.svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('gone');
    expect(a.post).not.toHaveBeenCalled();
    expect(b.post).not.toHaveBeenCalled();
  });

  it('the database transaction is not held open during the HTTP call (load, send, record are separate)', async () => {
    const order: string[] = [];
    const query = jest.fn(async (sql: string) => {
      order.push(sql.trimStart().startsWith('SELECT') ? 'load' : 'write');
      return { rows: sql.trimStart().startsWith('SELECT') ? [row()] : [], rowCount: 1 };
    });
    const db = {
      withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => {
        order.push('tx-begin');
        const r = await fn({ query });
        order.push('tx-end');
        return r;
      }),
    };
    const http: WebhookHttpClient = {
      post: jest.fn(async () => {
        order.push('http');
        return { kind: 'response', status: 200 } as const;
      }),
    };
    const svc = new DeliveryService(db as never, box, http, { send: jest.fn() });
    await svc.processDelivery(ORG, DELIVERY, NOW);
    expect(order.indexOf('http')).toBeGreaterThan(order.indexOf('tx-end'));
    expect(order.lastIndexOf('tx-begin')).toBeGreaterThan(order.indexOf('http'));
  });
});

describe('DeliveryService: email', () => {
  const emailRow = (over: Record<string, unknown> = {}) =>
    row({ dest_kind: 'email', url: null, secret_ciphertext: null, email_address: 'owner@example.test', verified_at: NOW, ...over });

  it('an UNVERIFIED address is never mailed', async () => {
    const { svc, send, writes } = setup(emailRow({ verified_at: null }));
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('skipped');
    expect(send).not.toHaveBeenCalled();
    expect(deliveryUpdate(writes).params[4]).toBe('unverified_destination');
  });

  it('the default (unconfigured) adapter yields skipped / not_configured, never "delivered"', async () => {
    const { svc, send, writes } = setup(emailRow());
    send.mockResolvedValueOnce('not_configured');
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('skipped');
    expect(deliveryUpdate(writes).params[4]).toBe('not_configured');
  });

  it('a verified address with a working adapter is delivered, as plain text', async () => {
    const { svc, send } = setup(emailRow());
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('delivered');
    const msg = send.mock.calls[0]![0] as { to: string; text: string; subject: string };
    expect(msg.to).toBe('owner@example.test');
    expect(msg.text).not.toMatch(/<[a-z]+>/i);
    expect(msg.text).not.toMatch(/\b(secure|safe)\b/i);
  });

  it('an adapter exception is retried as a network failure', async () => {
    const { svc, send } = setup(emailRow());
    send.mockRejectedValueOnce(new Error('smtp down'));
    await expect(svc.processDelivery(ORG, DELIVERY, NOW)).resolves.toBe('pending');
  });
});
