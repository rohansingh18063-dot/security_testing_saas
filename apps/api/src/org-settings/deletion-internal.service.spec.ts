import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { DeletionInternalController } from './deletion-internal.controller';
import { DeletionInternalService, sanitizeError } from './deletion-internal.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const PID = '33333333-3333-4333-8333-333333333333';
const DID = '44444444-4444-4444-8444-444444444444';
const OTHER = '55555555-5555-4555-8555-555555555555';

/** A tiny in-memory stand-in for the three tables, enough to check idempotency and the status transitions. */
const SID = '77777777-7777-4777-8777-777777777777';
const SID2 = '77777777-7777-4777-8777-777777777778';
type SnapRow = {
  id: string;
  object_key: string;
  object_deleted_at: string | null;
  history_object_key: string | null;
  files_object_key: string | null;
};
const DEFAULT_SNAPS: SnapRow[] = [
  { id: SID, object_key: `tenants/${ORG}/snapshots/s1.tar.gz`, object_deleted_at: null, history_object_key: null, files_object_key: null },
];

function setup(o: { status?: string; left?: number; snaps?: SnapRow[] } = {}) {
  const state = { status: o.status ?? 'queued', left: o.left ?? 0, sql: [] as string[] };
  const query = jest.fn(async (sql: string, _p?: unknown[]) => {
    state.sql.push(sql);
    if (sql.includes('FROM source_deletions WHERE id')) {
      return { rows: state.status === 'none' ? [] : [{ project_id: PID, status: state.status }] };
    }
    if (sql.startsWith('UPDATE source_deletions')) {
      const m = /status = '(\w+)'/.exec(sql);
      if (m) state.status = m[1]!;
      return { rows: [] };
    }
    if (sql.includes('SELECT object_key FROM uploads')) return { rows: [{ object_key: `tenants/${ORG}/uploads/u1.zip` }] };
    if (sql.includes('FROM snapshots s') && sql.includes('LEFT JOIN snapshot_manifests')) return { rows: o.snaps ?? DEFAULT_SNAPS };
    if (sql.includes('AS history')) return { rows: [{ uploads: '1', snapshots: '1', history: '1', manifests: '1' }] };
    if (sql.includes('count(*)')) return { rows: [{ n: String(state.left) }] };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new DeletionInternalService({ withTenant } as never), state, query };
}

describe('DeletionInternalService.getSpec', () => {
  it('returns keys read from the rows (bucket per table) and marks the deletion running', async () => {
    const m = setup();
    const s = await m.svc.getSpec(ORG, DID);
    expect(s.status).toBe('running');
    expect(s.objects).toEqual([
      { bucket: 'uploads', key: `tenants/${ORG}/uploads/u1.zip`, kind: 'upload' },
      { bucket: 'workspaces', key: `tenants/${ORG}/snapshots/s1.tar.gz`, kind: 'snapshot' },
      // No manifest row: the orphan-safe derived manifest key is still included.
      { bucket: 'workspaces', key: `tenants/${ORG}/snapshots/${SID}.files.json`, kind: 'manifest' },
    ]);
  });

  it('includes the history bundle and the manifest of every snapshot, also of already-deleted ones', async () => {
    const m = setup({
      snaps: [
        {
          id: SID,
          object_key: 'a.tar.gz',
          object_deleted_at: null,
          history_object_key: 'a.history.bundle',
          files_object_key: 'a.files.json',
        },
        {
          id: SID2,
          object_key: 'b.tar.gz',
          object_deleted_at: '2026-01-01',
          history_object_key: 'b.history.bundle',
          files_object_key: 'b.files.json',
        },
      ],
    });
    const s = await m.svc.getSpec(ORG, DID);
    const byKind = (k: string) => s.objects.filter((o) => o.kind === k).map((o) => o.key);
    expect(byKind('snapshot')).toEqual(['a.tar.gz']); // b's workspace object is already gone
    expect(byKind('history')).toEqual(['a.history.bundle', 'b.history.bundle']);
    expect(byKind('manifest')).toEqual(['a.files.json', 'b.files.json']);
  });

  it('a completed deletion answers an empty list and changes nothing', async () => {
    const m = setup({ status: 'completed' });
    const s = await m.svc.getSpec(ORG, DID);
    expect(s.objects).toEqual([]);
    expect(m.state.sql.some((q) => q.startsWith('UPDATE'))).toBe(false);
  });

  it('a retry after failure goes failed -> queued -> running (the only legal path)', async () => {
    const m = setup({ status: 'failed' });
    await m.svc.getSpec(ORG, DID);
    const updates = m.state.sql.filter((q) => q.startsWith('UPDATE source_deletions'));
    expect(updates[0]).toContain("status = 'queued'");
    expect(updates[1]).toContain("status = 'running'");
  });

  it('404 when the deletion is not visible to the token org', async () => {
    await expect(setup({ status: 'none' }).svc.getSpec(ORG, DID)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('DeletionInternalService.reportResult', () => {
  it('completed with nothing left: marks rows, completes, writes one audit row', async () => {
    const m = setup({ status: 'running' });
    const r = await m.svc.reportResult(ORG, DID, { status: 'completed', deletedKeys: ['k1'] });
    expect(r).toEqual({ status: 'completed' });
    expect(m.state.sql.some((q) => q.startsWith('UPDATE uploads SET object_deleted_at'))).toBe(true);
    expect(m.state.sql.filter((q) => q.includes("'source.deleted'"))).toHaveLength(1);
  });

  it('missing objects count as removed; the audit entry holds counts only, never keys', async () => {
    const m = setup({ status: 'running' });
    await m.svc.reportResult(ORG, DID, {
      status: 'completed',
      deletedKeys: ['secret/key-a'],
      missingKeys: ['secret/key-b'],
    });
    const audit = m.query.mock.calls.find((c) => String(c[0]).includes("'source.deleted'"))!;
    const meta = JSON.parse((audit[1] as string[])[2]!);
    expect(meta).toMatchObject({ deletionId: DID, objects: 1, missing: 1 });
    expect(meta.counts).toEqual({
      uploads: { deleted: 1, missing: 1 },
      snapshots: { deleted: 1, missing: 1 },
      historyBundles: { deleted: 1, missing: 1 },
      manifests: { deleted: 1, missing: 1 },
    });
    expect(JSON.stringify(meta)).not.toContain('secret/');
  });

  it('a snapshot is only marked deleted when workspace object, history bundle and manifest are all handled', async () => {
    const m = setup({ status: 'running' });
    await m.svc.reportResult(ORG, DID, { status: 'completed', deletedKeys: ['k1'] });
    const upd = m.state.sql.find((q) => q.startsWith('UPDATE snapshots'))!;
    expect(upd).toContain('history_object_key IS NULL OR s.history_object_key = ANY');
    expect(upd).toContain('snapshot_manifests');
  });

  it('is idempotent: a second completed report is a no-op that still answers completed', async () => {
    const m = setup({ status: 'running' });
    await m.svc.reportResult(ORG, DID, { status: 'completed', deletedKeys: ['k1'] });
    const writesBefore = m.state.sql.length;
    const again = await m.svc.reportResult(ORG, DID, { status: 'completed', deletedKeys: ['k1'] });
    expect(again).toEqual({ status: 'completed' });
    // Only the row lookup ran; no UPDATE, no second audit row.
    expect(m.state.sql.slice(writesBefore).every((q) => q.includes('FROM source_deletions WHERE id'))).toBe(true);
    expect(m.state.sql.filter((q) => q.includes("'source.deleted'"))).toHaveLength(1);
  });

  it('completed but objects still undeleted: becomes failed, not completed', async () => {
    const m = setup({ status: 'running', left: 2 });
    const r = await m.svc.reportResult(ORG, DID, { status: 'completed', deletedKeys: [] });
    expect(r).toEqual({ status: 'failed' });
    expect(m.state.status).toBe('failed');
  });

  it('a failed report stores a sanitised, capped message', async () => {
    const m = setup({ status: 'running' });
    await m.svc.reportResult(ORG, DID, { status: 'failed', error: 'boom\n\u0000' + 'x'.repeat(1900) });
    const call = m.query.mock.calls.find((c) => (c[0] as string).includes("status = 'failed', error = $2"))!;
    const msg = (call[1] as string[])[1]!;
    expect(msg.length).toBeLessThanOrEqual(300);
    expect(msg).not.toMatch(/[\u0000-\u001f]/);
    expect(sanitizeError(undefined)).toBe('Deletion failed');
  });

  it('a failed deletion that later reports completed re-queues first (failed -> completed is illegal)', async () => {
    const m = setup({ status: 'failed' });
    await m.svc.reportResult(ORG, DID, { status: 'completed', deletedKeys: ['k'] });
    const updates = m.state.sql.filter((q) => q.startsWith('UPDATE source_deletions'));
    expect(updates[0]).toContain("status = 'queued'");
    expect(m.state.status).toBe('completed');
  });

  it('400 for an invalid body', async () => {
    await expect(setup().svc.reportResult(ORG, DID, { status: 'maybe' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('DeletionInternalController token binding', () => {
  const svc = { getSpec: jest.fn(async () => ({})), reportResult: jest.fn(async () => ({})) };
  const ctrl = new DeletionInternalController(svc as never);
  const req = (deletionId?: string) =>
    ({ headers: {}, worker: { orgId: ORG, scope: 'delete', ...(deletionId ? { deletionId } : {}) } }) as never;

  it('accepts a token bound to the same deletion', () => {
    expect(() => ctrl.spec(req(DID), DID)).not.toThrow();
  });

  it('403 for a token bound to another deletion or to none', () => {
    expect(() => ctrl.spec(req(OTHER), DID)).toThrow(ForbiddenException);
    expect(() => ctrl.result(req(), DID, {})).toThrow(ForbiddenException);
  });

  it('400 for a non-UUID id', () => {
    expect(() => ctrl.spec(req(DID), 'not-a-uuid')).toThrow(BadRequestException);
  });
});
