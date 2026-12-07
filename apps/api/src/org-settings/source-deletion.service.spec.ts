import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth';
import { SourceDeletionService } from './source-deletion.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PID = '33333333-3333-4333-8333-333333333333';
const DID = '44444444-4444-4444-8444-444444444444';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

function setup(o: { projectName?: string | null; open?: boolean; insertError?: unknown } = {}) {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('FROM projects')) {
      return { rows: o.projectName === null ? [] : [{ name: o.projectName ?? 'My Project' }] };
    }
    if (sql.includes("status IN ('queued', 'running')")) return { rows: o.open ? [{ '?column?': 1 }] : [] };
    if (sql.includes('INSERT INTO source_deletions')) {
      if (o.insertError) throw o.insertError;
      return { rows: [{ id: DID }] };
    }
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  const queue = { enqueueDeletion: jest.fn(async () => undefined) };
  return { svc: new SourceDeletionService({ withTenant } as never, queue as never), query, queue };
}

describe('SourceDeletionService.requestDeletion', () => {
  it('queues a deletion when confirmName equals the exact project name', async () => {
    const m = setup();
    const r = await m.svc.requestDeletion(user, PID, { confirmName: 'My Project' });
    expect(r).toEqual({ deletionId: DID, status: 'queued' });
    expect(m.queue.enqueueDeletion).toHaveBeenCalledWith({ deletionId: DID, orgId: ORG, projectId: PID });
    const log = m.query.mock.calls.find((c) => (c[0] as string).includes('INSERT INTO audit_log'))!;
    expect(log[0]).toContain("'source.deletion_requested'");
  });

  it.each(['my project', 'My Project ', ' My Project', 'My', ''])(
    'rejects a wrong confirmation name %j with 400 and creates nothing',
    async (confirmName) => {
      const m = setup();
      await expect(m.svc.requestDeletion(user, PID, { confirmName })).rejects.toBeInstanceOf(BadRequestException);
      expect(m.query.mock.calls.some((c) => (c[0] as string).includes('INSERT INTO source_deletions'))).toBe(false);
      expect(m.queue.enqueueDeletion).not.toHaveBeenCalled();
    },
  );

  it('rejects a missing body with 400', async () => {
    const m = setup();
    await expect(m.svc.requestDeletion(user, PID, undefined)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('404 for a project that is not visible to the org (RLS hides other orgs)', async () => {
    const m = setup({ projectName: null });
    await expect(m.svc.requestDeletion(user, PID, { confirmName: 'x' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('409 when a deletion is already queued or running, and on a racing unique violation', async () => {
    await expect(setup({ open: true }).svc.requestDeletion(user, PID, { confirmName: 'My Project' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    const raced = setup({ insertError: Object.assign(new Error('dup'), { code: '23505' }) });
    await expect(raced.svc.requestDeletion(user, PID, { confirmName: 'My Project' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('marks the row failed and answers 503 when the enqueue fails', async () => {
    const m = setup();
    m.queue.enqueueDeletion.mockRejectedValueOnce(new Error('redis down'));
    await expect(m.svc.requestDeletion(user, PID, { confirmName: 'My Project' })).rejects.toThrow(/queue/i);
    expect(m.query.mock.calls.some((c) => (c[0] as string).includes("SET status = 'failed'"))).toBe(true);
  });
});
