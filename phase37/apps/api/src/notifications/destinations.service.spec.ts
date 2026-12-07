// Jest. Fakes for db, resolver and outbox; nothing real is contacted.
import { randomBytes } from 'node:crypto';
import { DestinationsService, toDestinationDto } from './destinations.service';
import { SecretBox } from './secret-box';

const USER = { userId: '11111111-1111-4111-8111-111111111111', orgId: '22222222-2222-4222-8222-222222222222', role: 'owner', sessionId: 's' } as const;
const KEY = randomBytes(32).toString('base64');
const publicDns = async () => [{ address: '93.184.216.34', family: 4 as const }];

function setup(opts: { count?: number; recentTest?: boolean; enabled?: boolean; boxKey?: string | undefined; resolver?: () => Promise<{ address: string; family: 4 | 6 }[]> } = {}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('count(*)')) return { rows: [{ n: String(opts.count ?? 0) }] };
    if (sql.includes('INSERT INTO notification_destinations')) {
      return {
        rows: [{
          id: params[0], kind: params[2], label: params[3], url: params[4], email_address: params[5], event_kinds: params[7],
          enabled: true, disabled_reason: null, verified_at: null, consecutive_failures: 0, created_at: new Date('2026-06-10T00:00:00Z'),
        }],
      };
    }
    if (sql.includes('SELECT enabled')) return { rows: [{ enabled: opts.enabled ?? true }] };
    if (sql.includes("e.kind = 'test.ping'")) return { rows: opts.recentTest ? [{}] : [] };
    return { rows: [], rowCount: 1 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const outbox = { emit: jest.fn(async () => 'evt') };
  const box = new SecretBox(() => ('boxKey' in opts ? opts.boxKey : KEY));
  const svc = new DestinationsService(db as never, box, outbox as never, opts.resolver ?? publicDns);
  return { svc, db, outbox, calls, box };
}

const webhook = (url = 'https://hooks.example.test/in?token=abc') => ({ kind: 'webhook', label: 'CI', url, eventKinds: ['audit.finished'] });

describe('DestinationsService.create', () => {
  it('stores ONLY ciphertext, returns the signing secret once, and shows the host (not path/query) afterwards', async () => {
    const { svc, calls } = setup();
    const out = await svc.create(USER as never, webhook());
    expect(out.signingSecret).toMatch(/^adwh_/);
    expect(out.destination.urlHost).toBe('hooks.example.test');
    expect(JSON.stringify(out.destination)).not.toContain('token=abc');

    const insert = calls.find((c) => c.sql.includes('INSERT INTO notification_destinations'))!;
    const stored = insert.params[6] as Buffer;
    expect(Buffer.isBuffer(stored)).toBe(true);
    expect(stored.toString('utf8')).not.toContain(out.signingSecret!);
    expect(JSON.stringify(insert.params.filter((p) => typeof p === 'string'))).not.toContain(out.signingSecret!);
    // and the audit log entry carries no URL and no secret
    const audit = calls.find((c) => c.sql.includes('INSERT INTO audit_log'))!;
    expect(JSON.stringify(audit.params)).not.toContain('hooks.example.test');
    expect(JSON.stringify(audit.params)).not.toContain(out.signingSecret!);
  });

  it.each([
    'http://hooks.example.test/in',
    'https://localhost/in',
    'https://127.0.0.1/in',
    'https://169.254.169.254/latest',
    'https://user:pw@hooks.example.test/in',
  ])('rejects %s with a plain 400 before touching the database', async (url) => {
    const { svc, db } = setup();
    await expect(svc.create(USER as never, webhook(url))).rejects.toMatchObject({ status: 400 });
    expect(db.withTenant).not.toHaveBeenCalled();
  });

  it('rejects a public-looking name that resolves to a private address', async () => {
    const { svc, db } = setup({ resolver: async () => [{ address: '10.0.0.7', family: 4 }] });
    await expect(svc.create(USER as never, webhook('https://sneaky.example.test/in'))).rejects.toMatchObject({ status: 400 });
    expect(db.withTenant).not.toHaveBeenCalled();
  });

  it('webhooks are unavailable (404 notifications_not_configured) without NOTIFY_SECRET_KEY', async () => {
    const { svc, db } = setup({ boxKey: undefined });
    await expect(svc.create(USER as never, webhook())).rejects.toMatchObject({ status: 404 });
    expect(db.withTenant).not.toHaveBeenCalled();
  });

  it('an email destination needs no key, has no secret, and is stored UNVERIFIED', async () => {
    const { svc } = setup({ boxKey: undefined });
    const out = await svc.create(USER as never, { kind: 'email', label: 'Me', emailAddress: 'me@example.test', eventKinds: ['regression.detected'] });
    expect(out.signingSecret).toBeNull();
    expect(out.destination.verifiedAt).toBeNull();
    expect(out.destination.emailAddress).toBe('me@example.test');
  });

  it('enforces the per-org limit with 409', async () => {
    const { svc } = setup({ count: 10 });
    await expect(svc.create(USER as never, webhook())).rejects.toMatchObject({ status: 409 });
  });

  it.each([
    [{}],
    [{ ...webhook(), eventKinds: [] }],
    [{ ...webhook(), eventKinds: ['not.an.event'] }],
    [{ ...webhook(), extra: 1 }],
    [{ ...webhook(), label: '   ' }],
  ])('rejects invalid body %j with 400', async (body) => {
    const { svc } = setup();
    await expect(svc.create(USER as never, body)).rejects.toMatchObject({ status: 400 });
  });
});

describe('DestinationsService.sendTest', () => {
  it('queues one test.ping aimed at this destination only', async () => {
    const { svc, outbox } = setup();
    await expect(svc.sendTest(USER as never, '33333333-3333-4333-8333-333333333333')).resolves.toEqual({ queued: true });
    expect(outbox.emit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'test.ping', onlyDestinationId: '33333333-3333-4333-8333-333333333333', auditId: null }));
  });
  it('is rate limited (429) and refuses a disabled destination (409)', async () => {
    await expect(setup({ recentTest: true }).svc.sendTest(USER as never, '33333333-3333-4333-8333-333333333333')).rejects.toMatchObject({ status: 429 });
    await expect(setup({ enabled: false }).svc.sendTest(USER as never, '33333333-3333-4333-8333-333333333333')).rejects.toMatchObject({ status: 409 });
  });
});

describe('toDestinationDto', () => {
  it('never exposes a ciphertext field and tolerates a malformed stored URL', () => {
    const dto = toDestinationDto({
      id: 'i', kind: 'webhook', label: 'x', url: 'not a url', email_address: null, event_kinds: ['audit.finished'],
      enabled: true, disabled_reason: null, verified_at: null, consecutive_failures: 0, created_at: new Date(0),
    });
    expect(dto.urlHost).toBeNull();
    expect(Object.keys(dto)).not.toContain('secret_ciphertext');
    expect(Object.keys(dto)).not.toContain('url');
  });
});
