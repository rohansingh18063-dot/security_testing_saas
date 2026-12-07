import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { RunnerConfig } from './config.js';

/**
 * Reads the already-ingested snapshot tarball (tenants/{orgId}/snapshots/{uuid}.tar.gz, bucket 'workspaces').
 * The key comes from the API claim response (taken from the snapshots table), never from a user.
 * The runner buffers the compressed bytes under a hard cap and pipes them to the sandbox; it does NOT unpack them
 * on the host (unpacking happens inside the sandbox, so a hostile archive meets the sandbox, not the host).
 */
export function createSnapshotFetcher(cfg: Pick<RunnerConfig, 'S3_ENDPOINT' | 'S3_ACCESS_KEY' | 'S3_SECRET_KEY' | 'S3_REGION' | 'S3_BUCKET_WORKSPACES' | 'SANDBOX_MAX_SNAPSHOT_BYTES'>) {
  const s3 = new S3Client({
    endpoint: cfg.S3_ENDPOINT,
    region: cfg.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: cfg.S3_ACCESS_KEY, secretAccessKey: cfg.S3_SECRET_KEY },
  });
  return async (objectKey: string): Promise<Buffer> => {
    if (!objectKey.startsWith('tenants/') || objectKey.includes('..')) throw new Error('unexpected object key');
    const out = await s3.send(new GetObjectCommand({ Bucket: cfg.S3_BUCKET_WORKSPACES, Key: objectKey }));
    if (!out.Body) throw new Error('empty body');
    const chunks: Buffer[] = [];
    let n = 0;
    for await (const chunk of out.Body as AsyncIterable<Uint8Array>) {
      n += chunk.length;
      if (n > cfg.SANDBOX_MAX_SNAPSHOT_BYTES) throw new Error('snapshot exceeds cap');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  };
}
