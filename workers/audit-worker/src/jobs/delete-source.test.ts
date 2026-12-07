import { describe, expect, it, vi } from 'vitest';
import { DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { processDeleteSource, type DeletionApi } from './delete-source.js';

const job = { deletionId: 'd1', orgId: 'o', projectId: 'p', workerToken: 't' };
const objects = [
  { bucket: 'uploads' as const, key: 'u.zip', kind: 'upload' as const },
  { bucket: 'workspaces' as const, key: 's.tar.gz', kind: 'snapshot' as const },
  { bucket: 'workspaces' as const, key: 's.history.bundle', kind: 'history' as const },
  { bucket: 'workspaces' as const, key: 's.files.json', kind: 'manifest' as const },
];

function fake(opts: { absent?: string[]; failDelete?: string[] } = {}) {
  const store = new Set(objects.map((o) => o.key).filter((k) => !(opts.absent ?? []).includes(k)));
  const calls: string[] = [];
  const s3 = {
    send: vi.fn(async (cmd: unknown) => {
      if (cmd instanceof HeadObjectCommand) {
        const k = cmd.input.Key as string;
        calls.push(`head:${k}`);
        if (!store.has(k)) throw Object.assign(new Error('nf'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
        return {};
      }
      if (cmd instanceof DeleteObjectCommand) {
        const k = cmd.input.Key as string;
        if ((opts.failDelete ?? []).includes(k)) throw new Error('denied');
        calls.push(`del:${k}`);
        store.delete(k);
        return {};
      }
      throw new Error('unexpected');
    }),
  };
  const postResult = vi.fn(async () => {});
  const api: DeletionApi = { getSpec: async () => ({ status: 'running', objects }), postResult };
  return { s3, api, postResult, store, calls };
}
const buckets = { uploads: 'up', workspaces: 'ws' };

describe('processDeleteSource', () => {
  it('deletes upload, snapshot, history bundle and manifest', async () => {
    const f = fake();
    await processDeleteSource(job, { s3: f.s3 as never, buckets, api: f.api });
    expect(f.store.size).toBe(0);
    expect(f.postResult).toHaveBeenCalledWith('d1', {
      status: 'completed',
      deletedKeys: objects.map((o) => o.key),
      missingKeys: [],
    });
  });

  it('absent objects are not an error and are reported as missing', async () => {
    const f = fake({ absent: ['s.history.bundle', 's.files.json'] });
    await processDeleteSource(job, { s3: f.s3 as never, buckets, api: f.api });
    expect(f.postResult).toHaveBeenCalledWith('d1', {
      status: 'completed',
      deletedKeys: ['u.zip', 's.tar.gz'],
      missingKeys: ['s.history.bundle', 's.files.json'],
    });
  });

  it('a failed delete reports partial progress and throws for retry', async () => {
    const f = fake({ failDelete: ['s.history.bundle'] });
    await expect(processDeleteSource(job, { s3: f.s3 as never, buckets, api: f.api })).rejects.toThrow(/incomplete/);
    const body = (f.postResult.mock.calls[0] as unknown[])[1] as { status: string; deletedKeys: string[] };
    expect(body.status).toBe('failed');
    expect(body.deletedKeys).toEqual(['u.zip', 's.tar.gz', 's.files.json']);
  });

  it('an already completed deletion is a no-op', async () => {
    const f = fake();
    const api: DeletionApi = { getSpec: async () => ({ status: 'completed', objects: [] }), postResult: f.postResult };
    await processDeleteSource(job, { s3: f.s3 as never, buckets, api });
    expect(f.s3.send).not.toHaveBeenCalled();
  });
});
