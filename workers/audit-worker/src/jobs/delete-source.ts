import { DeleteObjectCommand, HeadObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { DeleteJobData } from '@audit/shared';
import { log, logError } from '../log.js';

/**
 * "Delete source now" job. The payload holds ids and a delete-scope worker token only; the object keys to delete are
 * read from GET /v1/internal/deletions/:id/spec (the API reads them from its own rows), so a forged job cannot point
 * the worker at another file. The list covers uploads, workspace snapshots, git history bundles and file-list
 * manifests. Each key is probed first (HeadObject): an absent object is not an error, it is reported as missing so
 * the audit entry can say so. A retry is safe either way.
 * Logs carry ids and counts only (never keys, never the token).
 */

export interface DeletionSpec {
  status: string;
  objects: { bucket: 'uploads' | 'workspaces'; key: string; kind?: 'upload' | 'snapshot' | 'history' | 'manifest' }[];
}

export interface DeletionApi {
  getSpec(deletionId: string): Promise<DeletionSpec>;
  postResult(deletionId: string, body: { status: 'completed' | 'failed'; deletedKeys: string[]; missingKeys?: string[]; error?: string }): Promise<void>;
}

export interface DeleteSourceDeps {
  s3: Pick<S3Client, 'send'>;
  buckets: { uploads: string; workspaces: string };
  api: DeletionApi;
}

export function createDeletionApi(o: { baseUrl: string; token: string; fetchImpl?: typeof fetch }): DeletionApi {
  const f = o.fetchImpl ?? fetch;
  const root = o.baseUrl.replace(/\/+$/, '');
  const call = async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> => {
    const res = await f(`${root}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-worker-token': o.token },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`API ${method} ${path} answered ${res.status}`);
    const text = await res.text();
    return text ? (JSON.parse(text) as unknown) : null;
  };
  const p = (id: string) => `/v1/internal/deletions/${encodeURIComponent(id)}`;
  return {
    async getSpec(id) {
      const raw = (await call('GET', `${p(id)}/spec`)) as DeletionSpec | null;
      if (!raw || !Array.isArray(raw.objects)) throw new Error('Unexpected deletion spec');
      return raw;
    },
    async postResult(id, body) {
      await call('POST', `${p(id)}/result`, body);
    },
  };
}

function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.Code === 'NoSuchKey';
}

export async function processDeleteSource(job: DeleteJobData, deps: DeleteSourceDeps): Promise<void> {
  const spec = await deps.api.getSpec(job.deletionId);
  if (spec.status === 'completed') {
    log('deletion already completed', { deletionId: job.deletionId });
    return;
  }
  const deletedKeys: string[] = [];
  const missingKeys: string[] = [];
  let failures = 0;
  for (const o of spec.objects) {
    const bucket = o.bucket === 'uploads' ? deps.buckets.uploads : o.bucket === 'workspaces' ? deps.buckets.workspaces : null;
    if (!bucket) {
      failures++;
      continue;
    }
    try {
      try {
        await deps.s3.send(new HeadObjectCommand({ Bucket: bucket, Key: o.key }));
      } catch (err) {
        if (!isNotFound(err)) throw err;
        missingKeys.push(o.key);
        continue;
      }
      await deps.s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: o.key }));
      deletedKeys.push(o.key);
    } catch (err) {
      failures++;
      logError('object delete failed', { deletionId: job.deletionId, error: err instanceof Error ? err.name : 'error' });
    }
  }
  if (failures > 0) {
    // Report what was removed so progress is kept, then throw so BullMQ retries the rest.
    await deps.api.postResult(job.deletionId, {
      status: 'failed',
      deletedKeys,
      missingKeys,
      error: `${failures} object(s) could not be deleted`,
    });
    throw new Error(`Deletion incomplete: ${failures} failed`);
  }
  await deps.api.postResult(job.deletionId, { status: 'completed', deletedKeys, missingKeys });
  const byKind = (k: string) => spec.objects.filter((o) => o.kind === k).length;
  log('deletion done', {
    deletionId: job.deletionId,
    deleted: deletedKeys.length,
    missing: missingKeys.length,
    uploads: byKind('upload'),
    snapshots: byKind('snapshot'),
    historyBundles: byKind('history'),
    manifests: byKind('manifest'),
  });
}
