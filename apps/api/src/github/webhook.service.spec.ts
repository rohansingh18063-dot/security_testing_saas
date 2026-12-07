import { BadRequestException, InternalServerErrorException, UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { GithubWebhookService, verifyGithubSignature } from './webhook.service';

const SECRET = 'test-only-fake-webhook-secret-0123456789-XXXX'; // obviously fake
const ORG = '11111111-1111-4111-8111-111111111111';
const INST_ROW = '22222222-2222-4222-8222-222222222222';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const SHA = 'c'.repeat(40);

const sig = (raw: Buffer | string, secret = SECRET): string =>
  `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

const pushBody = (over: Record<string, unknown> = {}): Buffer =>
  Buffer.from(
    JSON.stringify({
      ref: 'refs/heads/main',
      after: SHA,
      repository: { id: 777 },
      installation: { id: 42 },
      ...over,
    }),
  );

/** Fake DbService: scripted find_org / project lookups, an in-memory "seen" set, every statement recorded. */
function makeDeps(opts: { orgs?: { org_id: string; installation_row_id: string }[]; projects?: string[] } = {}) {
  const seen = new Set<string>();
  const statements: string[] = [];
  const clientQuery = async (sql: string, params: unknown[] = []) => {
    statements.push(sql);
    if (sql.includes('github_webhook_seen')) {
      const id = params[0] as string;
      const fresh = !seen.has(id);
      seen.add(id);
      return { rows: [{ fresh }] };
    }
    if (sql.includes('github_webhook_find_org')) return { rows: opts.orgs ?? [{ org_id: ORG, installation_row_id: INST_ROW }] };
    if (sql.includes('SELECT p.id')) return { rows: (opts.projects ?? [PROJECT]).map((id) => ({ id })) };
    return { rows: [] };
  };
  const client = { query: clientQuery };
  const db = {
    withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn(client)),
    withTenant: jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn(client)),
  };
  const sync = {
    loadTarget: jest.fn(async (_c: unknown, _org: string, projectId: string) => ({ projectId, repoFullName: 'octo/repo' })),
    enqueueResolved: jest.fn(async () => 'queued' as const),
  };
  return { db, sync, statements, svc: new GithubWebhookService(db as never, sync as never) };
}

describe('verifyGithubSignature', () => {
  const raw = Buffer.from('{"zen":"hi"}');
  it('accepts the correct signature', () => {
    expect(verifyGithubSignature(SECRET, raw, sig(raw))).toBe(true);
  });
  it('rejects a signature over different bytes, another secret, a missing or malformed header', () => {
    expect(verifyGithubSignature(SECRET, raw, sig('{"zen":"ho"}'))).toBe(false);
    expect(verifyGithubSignature(SECRET, raw, sig(raw, 'another-secret-another-secret-another-1'))).toBe(false);
    expect(verifyGithubSignature(SECRET, raw, undefined)).toBe(false);
    expect(verifyGithubSignature(SECRET, raw, '')).toBe(false);
    expect(verifyGithubSignature(SECRET, raw, 'sha1=' + 'a'.repeat(40))).toBe(false);
    expect(verifyGithubSignature(SECRET, raw, 'sha256=short')).toBe(false);
    expect(verifyGithubSignature(SECRET, raw, 'sha256=' + 'z'.repeat(64))).toBe(false);
  });
});

describe('GithubWebhookService', () => {
  const saved = process.env.GITHUB_WEBHOOK_SECRET;
  beforeEach(() => {
    process.env.GITHUB_WEBHOOK_SECRET = SECRET;
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
    else process.env.GITHUB_WEBHOOK_SECRET = saved;
  });

  const headers = (raw: Buffer, over: Record<string, string | undefined> = {}) => ({
    signature: sig(raw),
    delivery: 'd-0001',
    event: 'push',
    ...over,
  });

  it('refuses an invalid signature BEFORE touching the database', async () => {
    const m = makeDeps();
    const raw = pushBody();
    await expect(m.svc.handle(raw, headers(raw, { signature: sig(raw, 'another-secret-another-secret-another-1') }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(m.db.withoutTenant).not.toHaveBeenCalled();
    expect(m.db.withTenant).not.toHaveBeenCalled();
    expect(m.sync.enqueueResolved).not.toHaveBeenCalled();
  });

  it('refuses a missing signature header', async () => {
    const m = makeDeps();
    const raw = pushBody();
    await expect(m.svc.handle(raw, headers(raw, { signature: undefined }))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(m.db.withoutTenant).not.toHaveBeenCalled();
  });

  it('refuses a body altered after signing', async () => {
    const m = makeDeps();
    const signed = pushBody();
    const tampered = pushBody({ after: 'd'.repeat(40) });
    await expect(m.svc.handle(tampered, headers(tampered, { signature: sig(signed) }))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('fails closed (no processing) when the raw body is not a Buffer', async () => {
    const m = makeDeps();
    await expect(m.svc.handle({ ref: 'refs/heads/main' }, { signature: sig('x'), delivery: 'd', event: 'push' })).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(m.db.withoutTenant).not.toHaveBeenCalled();
  });

  it('rejects malformed delivery/event headers and non-JSON bodies after a valid signature', async () => {
    const m = makeDeps();
    const raw = pushBody();
    await expect(m.svc.handle(raw, headers(raw, { delivery: undefined }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(m.svc.handle(raw, headers(raw, { delivery: 'a b' }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(m.svc.handle(raw, headers(raw, { event: 'Push;drop' }))).rejects.toBeInstanceOf(BadRequestException);
    const junk = Buffer.from('not json');
    await expect(m.svc.handle(junk, headers(junk))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers ping without touching tenants', async () => {
    const m = makeDeps();
    const raw = Buffer.from('{"zen":"Keep it logically awesome."}');
    expect(await m.svc.handle(raw, headers(raw, { event: 'ping' }))).toEqual({ status: 'pong' });
    expect(m.db.withTenant).not.toHaveBeenCalled();
  });

  it('REPLAY: a second delivery with the same id is a duplicate and triggers nothing', async () => {
    const m = makeDeps();
    const raw = pushBody();
    expect((await m.svc.handle(raw, headers(raw))).status).toBe('processed');
    expect(m.sync.enqueueResolved).toHaveBeenCalledTimes(1);

    expect(await m.svc.handle(raw, headers(raw))).toEqual({ status: 'duplicate' });
    expect(m.sync.enqueueResolved).toHaveBeenCalledTimes(1); // still one
  });

  it('push: queues a sync pinned to the pushed commit for auto-sync projects, as a system actor', async () => {
    const m = makeDeps();
    const raw = pushBody();
    await m.svc.handle(raw, headers(raw));
    expect(m.sync.enqueueResolved).toHaveBeenCalledWith(ORG, null, expect.objectContaining({ projectId: PROJECT }), SHA, 'push');
    // The auto-sync opt-in is part of the SQL, not a post-filter.
    expect(m.statements.some((s) => s.includes('p.auto_sync = true'))).toBe(true);
  });

  it('push: nothing is queued when no project opted in', async () => {
    const m = makeDeps({ projects: [] });
    const raw = pushBody();
    const out = await m.svc.handle(raw, headers(raw));
    expect(out.status).toBe('processed');
    expect(m.sync.enqueueResolved).not.toHaveBeenCalled();
  });

  it('push: unknown installation is ignored', async () => {
    const m = makeDeps({ orgs: [] });
    const raw = pushBody();
    expect((await m.svc.handle(raw, headers(raw))).status).toBe('ignored');
    expect(m.db.withTenant).not.toHaveBeenCalled();
  });

  it.each([
    ['a tag', { ref: 'refs/tags/v1' }],
    ['a branch deletion', { deleted: true, after: '0'.repeat(40) }],
    ['an all-zero commit', { after: '0'.repeat(40) }],
    ['a malformed commit id', { after: 'xyz' }],
    ['an unsafe branch name', { ref: 'refs/heads/-rf' }],
    ['a path-like branch name', { ref: 'refs/heads/a/../b' }],
  ])('push: ignores %s', async (_n, over) => {
    const m = makeDeps();
    const raw = pushBody(over);
    expect((await m.svc.handle(raw, headers(raw))).status).toBe('ignored');
    expect(m.sync.enqueueResolved).not.toHaveBeenCalled();
  });

  it('push: one failing project does not stop the others', async () => {
    const m = makeDeps({ projects: [PROJECT, '44444444-4444-4444-8444-444444444444'] });
    m.sync.enqueueResolved.mockRejectedValueOnce(new Error('redis down')).mockResolvedValueOnce('queued');
    const raw = pushBody();
    const out = await m.svc.handle(raw, headers(raw));
    expect(out).toEqual({ status: 'processed', detail: 'queued 1' });
    expect(m.sync.enqueueResolved).toHaveBeenCalledTimes(2);
  });

  it('installation deleted: auto-sync off, rows removed, audit row written (all with bound parameters)', async () => {
    const m = makeDeps();
    const raw = Buffer.from(JSON.stringify({ action: 'deleted', installation: { id: 42 } }));
    expect((await m.svc.handle(raw, headers(raw, { event: 'installation' }))).status).toBe('processed');
    expect(m.statements.some((s) => s.includes('SET auto_sync = false'))).toBe(true);
    expect(m.statements.some((s) => s.startsWith('DELETE FROM github_installations'))).toBe(true);
    expect(m.statements.some((s) => s.includes('INSERT INTO audit_log'))).toBe(true);
  });

  it('installation: other actions (e.g. created) are ignored', async () => {
    const m = makeDeps();
    const raw = Buffer.from(JSON.stringify({ action: 'created', installation: { id: 42 } }));
    expect((await m.svc.handle(raw, headers(raw, { event: 'installation' }))).status).toBe('ignored');
  });

  it('unhandled events are acknowledged and ignored', async () => {
    const m = makeDeps();
    const raw = Buffer.from('{}');
    expect((await m.svc.handle(raw, headers(raw, { event: 'issues' }))).status).toBe('ignored');
  });
});
