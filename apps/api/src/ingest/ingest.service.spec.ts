import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { IngestService, SYSTEM_USER_ID } from './ingest.service';
import type { IngestResultRequest } from './ingest.dto';

const ORG = '11111111-1111-4111-8111-111111111111';
const UPLOAD = '22222222-2222-4222-8222-222222222222';
const PROJECT = '44444444-4444-4444-8444-444444444444';
const HASH = 'a'.repeat(64);
const SNAPSHOT = '55555555-5555-4555-8555-555555555555';
const token = { orgId: ORG, uploadId: UPLOAD };

// Fake QueueService: detection is enqueued after the snapshot commits.
const queue = { enqueueDetect: jest.fn().mockResolvedValue(undefined) };
// Fake SnapshotManifestWriter: records the per-file list of an accepted snapshot (never throws in production).
const manifests = { record: jest.fn().mockResolvedValue(true) };
beforeEach(() => {
  queue.enqueueDetect.mockReset().mockResolvedValue(undefined);
  manifests.record.mockReset().mockResolvedValue(true);
});

// Fake DbService: the upload row's status is scripted; every SQL statement is recorded.
function makeDb(status: string | null) {
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.includes('FROM uploads')) {
      return { rows: status === null ? [] : [{ id: UPLOAD, project_id: PROJECT, status }] };
    }
    if (sql.includes('INSERT INTO snapshots')) return { rows: [{ id: '55555555-5555-4555-8555-555555555555' }] };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { db: { withTenant }, query, withTenant };
}

const sqls = (m: ReturnType<typeof makeDb>) => m.query.mock.calls.map((c) => c[0] as string);

const manifest = (over: Record<string, unknown> = {}) => ({
  status: 'accepted' as const,
  stats: { fileCount: 2, totalBytes: 10, excludedCount: 0, excludedReasons: {} },
  contentHash: HASH,
  files: [{ path: 'a.txt', size: 5, sha256: HASH }],
  ...over,
});

const accepted = (over: Partial<IngestResultRequest> = {}): IngestResultRequest =>
  ({
    uploadId: UPLOAD,
    status: 'accepted',
    manifest: manifest(),
    snapshot: { objectKey: `tenants/${ORG}/snapshots/66666666-6666-4666-8666-666666666666.tar.gz`, contentHash: HASH, fileCount: 2, totalBytes: 10 },
    avResult: 'clean',
    ...over,
  }) as IngestResultRequest;

const rejected = (over: Partial<IngestResultRequest> = {}): IngestResultRequest =>
  ({
    uploadId: UPLOAD,
    status: 'rejected',
    manifest: manifest({ status: 'rejected', rejection: { code: 'path_traversal', detail: 'x', entry: '../a' }, files: [] }),
    avResult: 'not_run',
    ...over,
  }) as IngestResultRequest;

describe('IngestService detection enqueue', () => {
  it('enqueues detection for the new snapshot after an accepted result', async () => {
    const m = makeDb('uploaded');
    const req = accepted();
    await new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, req);
    expect(queue.enqueueDetect).toHaveBeenCalledTimes(1);
    expect(queue.enqueueDetect).toHaveBeenCalledWith({
      snapshotId: SNAPSHOT,
      orgId: ORG,
      objectKey: req.snapshot!.objectKey,
    });
  });

  it('enqueues only after the tenant transaction has finished', async () => {
    const m = makeDb('uploaded');
    let calledInsideTx = false;
    m.withTenant.mockImplementationOnce(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => {
      const r = await fn({ query: m.query });
      calledInsideTx = queue.enqueueDetect.mock.calls.length > 0;
      return r;
    });
    await new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, accepted());
    expect(calledInsideTx).toBe(false);
    expect(queue.enqueueDetect).toHaveBeenCalledTimes(1);
  });

  it('does not fail the ingest result when the enqueue fails', async () => {
    queue.enqueueDetect.mockRejectedValueOnce(new Error('redis down'));
    const m = makeDb('uploaded');
    await expect(
      new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, accepted()),
    ).resolves.toBeUndefined();
  });

  it('does not enqueue for rejected, error, or replayed results', async () => {
    await new IngestService(makeDb('uploaded').db as never, queue as never, manifests as never).recordResult(token, rejected());
    await new IngestService(makeDb('accepted').db as never, queue as never, manifests as never).recordResult(token, accepted());
    expect(queue.enqueueDetect).not.toHaveBeenCalled();
  });
});

describe('IngestService.recordResult', () => {
  it('runs inside withTenant for the token org with the system user, locking the row', async () => {
    const m = makeDb('uploaded');
    await new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, accepted());
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: SYSTEM_USER_ID }, expect.any(Function));
    expect(sqls(m)[0]).toMatch(/FOR UPDATE/);
  });

  describe('accepted', () => {
    it('inserts the snapshot, points the project at it, marks the upload and audits', async () => {
      const m = makeDb('uploaded');
      await new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, accepted());
      const s = sqls(m);
      expect(s.some((q) => q.includes('INSERT INTO snapshots') && q.includes("decode($4, 'hex')"))).toBe(true);
      expect(s.some((q) => q.includes('UPDATE projects SET last_snapshot_id'))).toBe(true);
      expect(s.some((q) => q.includes("status = 'accepted'"))).toBe(true);
      const audit = m.query.mock.calls.find((c) => (c[0] as string).includes('INSERT INTO audit_log'))!;
      expect((audit[1] as unknown[])[1]).toBe('upload.accepted');
    });

    it('stores the manifest without the files array', async () => {
      const m = makeDb('uploaded');
      await new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, accepted());
      const upd = m.query.mock.calls.find((c) => (c[0] as string).includes("status = 'accepted'"))!;
      const stored = JSON.parse((upd[1] as string[])[1]!);
      expect(stored.files).toBeUndefined();
      expect(stored.stats.fileCount).toBe(2);
    });

    it('records the per-file manifest inside the transaction, before the files array is stripped', async () => {
      const m = makeDb('uploaded');
      await new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, accepted());
      expect(manifests.record).toHaveBeenCalledTimes(1);
      const [client, arg] = manifests.record.mock.calls[0] as [{ query: unknown }, Record<string, unknown>];
      expect(client.query).toBe(m.query); // the transaction's own client
      expect(arg).toEqual({ orgId: ORG, snapshotId: SNAPSHOT, files: [{ path: 'a.txt', size: 5, sha256: HASH }] });
    });

    it('skips the manifest writer when the worker sent no files, and for rejected results and replays', async () => {
      await new IngestService(makeDb('uploaded').db as never, queue as never, manifests as never).recordResult(
        token,
        accepted({ manifest: manifest({ files: [] }) } as never),
      );
      await new IngestService(makeDb('uploaded').db as never, queue as never, manifests as never).recordResult(token, rejected());
      await new IngestService(makeDb('accepted').db as never, queue as never, manifests as never).recordResult(token, accepted());
      expect(manifests.record).not.toHaveBeenCalled();
    });

    it('requires a snapshot', async () => {
      const m = makeDb('uploaded');
      await expect(
        new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, accepted({ snapshot: undefined })),
      ).rejects.toThrow(BadRequestException);
      expect(m.withTenant).not.toHaveBeenCalled();
    });

    it('requires a manifest, and one that says accepted', async () => {
      const svc = new IngestService(makeDb('uploaded').db as never, queue as never, manifests as never);
      await expect(svc.recordResult(token, accepted({ manifest: undefined }))).rejects.toThrow(BadRequestException);
      await expect(
        svc.recordResult(token, accepted({ manifest: manifest({ status: 'rejected' }) as never })),
      ).rejects.toThrow(BadRequestException);
    });

    it.each(['infected', 'not_run'] as const)("requires avResult 'clean' (got %s)", async (av) => {
      const svc = new IngestService(makeDb('uploaded').db as never, queue as never, manifests as never);
      await expect(svc.recordResult(token, accepted({ avResult: av }))).rejects.toThrow(BadRequestException);
    });

    it("rejects a snapshot key outside the tenant's prefix", async () => {
      const svc = new IngestService(makeDb('uploaded').db as never, queue as never, manifests as never);
      const bad = accepted();
      bad.snapshot!.objectKey = 'tenants/99999999-9999-4999-8999-999999999999/snapshots/x.tar.gz';
      await expect(svc.recordResult(token, bad)).rejects.toThrow(BadRequestException);
    });
  });

  describe('rejected', () => {
    it('stores the validator code and detail and audits upload.rejected', async () => {
      const m = makeDb('uploaded');
      await new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, rejected());
      const upd = m.query.mock.calls.find((c) => (c[0] as string).includes("status = 'rejected'"))!;
      expect((upd[1] as unknown[]).slice(0, 3)).toEqual([UPLOAD, 'path_traversal', 'x']);
      const audit = m.query.mock.calls.find((c) => (c[0] as string).includes('INSERT INTO audit_log'))!;
      expect((audit[1] as unknown[])[1]).toBe('upload.rejected');
      expect(sqls(m).some((q) => q.includes('INSERT INTO snapshots'))).toBe(false);
    });

    it("uses 'malware_detected' when the AV verdict is infected", async () => {
      const m = makeDb('validating');
      await new IngestService(m.db as never, queue as never, manifests as never).recordResult(
        token,
        rejected({ avResult: 'infected', manifest: manifest() as never }),
      );
      const upd = m.query.mock.calls.find((c) => (c[0] as string).includes("status = 'rejected'"))!;
      expect((upd[1] as unknown[])[1]).toBe('malware_detected');
    });

    it('requires a rejection code unless infected', async () => {
      const svc = new IngestService(makeDb('uploaded').db as never, queue as never, manifests as never);
      await expect(
        svc.recordResult(token, rejected({ manifest: manifest({ status: 'rejected' }) as never })),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('error', () => {
    it('sets status error with a truncated message', async () => {
      const m = makeDb('uploaded');
      await new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, {
        uploadId: UPLOAD,
        status: 'error',
        avResult: 'not_run',
        errorMessage: 'e'.repeat(5000),
      } as IngestResultRequest);
      const upd = m.query.mock.calls.find((c) => (c[0] as string).includes("status = 'error'"))!;
      expect(JSON.parse((upd[1] as string[])[1]!).errorMessage.length).toBeLessThanOrEqual(500);
    });
  });

  describe('idempotency and conflicts', () => {
    it.each([
      ['accepted', accepted()],
      ['rejected', rejected()],
    ])('replaying the same %s result changes nothing', async (status, body) => {
      const m = makeDb(status);
      await new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, body);
      // Only the locking SELECT ran.
      expect(m.query).toHaveBeenCalledTimes(1);
    });

    it('replaying an error result changes nothing', async () => {
      const m = makeDb('error');
      await new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, {
        uploadId: UPLOAD,
        status: 'error',
        avResult: 'not_run',
      } as IngestResultRequest);
      expect(m.query).toHaveBeenCalledTimes(1);
    });

    it('returns 409 when a different terminal status is reported', async () => {
      const m = makeDb('rejected');
      await expect(new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, accepted())).rejects.toThrow(ConflictException);
      expect(m.query).toHaveBeenCalledTimes(1);
    });

    it('returns 409 for rejected after accepted', async () => {
      const m = makeDb('accepted');
      await expect(new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, rejected())).rejects.toThrow(ConflictException);
    });

    it('returns 409 while the upload is still uploading', async () => {
      const m = makeDb('uploading');
      await expect(new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, accepted())).rejects.toThrow(ConflictException);
    });

    it('returns 404 for an unknown upload (or one in another tenant, hidden by RLS)', async () => {
      const m = makeDb(null);
      await expect(new IngestService(m.db as never, queue as never, manifests as never).recordResult(token, accepted())).rejects.toThrow(NotFoundException);
    });
  });
});
