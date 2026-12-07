import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import {
  INGEST_LIMITS,
  INGEST_QUEUE,
  IngestManifestSchema,
  type IngestJobData,
  type IngestManifest,
  type IngestResultRequest,
} from '@audit/shared';
import type { WorkerConfig } from './config.js';
import { postIngestResult } from './api-client.js';
import { runAntivirus } from './av-runner.js';
import { packTree } from './pack.js';
import { runValidator } from './sandbox-runner.js';

class SizeCapError extends Error {}

/** Counts bytes and aborts the pipeline once the cap is exceeded. */
function capStream(maxBytes: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      seen += chunk.length;
      if (seen > maxBytes) cb(new SizeCapError('download exceeded size cap'));
      else cb(null, chunk);
    },
  });
}

export function createS3(cfg: WorkerConfig): S3Client {
  return new S3Client({
    endpoint: cfg.S3_ENDPOINT,
    region: cfg.S3_REGION,
    forcePathStyle: true, // required for MinIO
    credentials: { accessKeyId: cfg.S3_ACCESS_KEY, secretAccessKey: cfg.S3_SECRET_KEY },
  });
}

/**
 * Core pipeline for one job. Returns the request body to send to the API.
 * Kept separate from the BullMQ wiring so it can be exercised in isolation.
 * All filesystem paths are built from trusted constants under `tmp`; no name
 * from the archive or manifest is ever used as a path.
 */
export async function processIngest(
  data: IngestJobData,
  cfg: WorkerConfig,
  s3: S3Client,
  tmp: string,
): Promise<IngestResultRequest> {
  const { uploadId, orgId, objectKey } = data;
  const fail = (errorMessage: string): IngestResultRequest => ({
    uploadId,
    status: 'error',
    avResult: 'not_run',
    errorMessage,
  });

  const zipPath = join(tmp, 'upload.zip');
  const outDir = join(tmp, 'out');
  // 0o777 so the container's unprivileged uid (65532) can write; the parent tmp dir is 0o700.
  await mkdir(outDir, { mode: 0o777 });
  await chmod(outDir, 0o777);

  // 1. Download with a hard byte cap (maxZipBytes + 1 lets us detect oversize).
  const obj = await s3.send(new GetObjectCommand({ Bucket: cfg.S3_BUCKET_UPLOADS, Key: objectKey }));
  if (!obj.Body) return fail('upload object has no body');
  try {
    await pipeline(
      obj.Body as Readable,
      capStream(INGEST_LIMITS.maxZipBytes + 1),
      createWriteStream(zipPath, { mode: 0o600 }),
    );
  } catch (e) {
    if (e instanceof SizeCapError) return fail('upload exceeds size limit');
    throw e;
  }
  await chmod(zipPath, 0o644); // readable by the sandbox user; unreachable through the 0o700 parent

  // 2. Validator container (never throws for hostile archives; output is the manifest).
  await runValidator({ dockerBin: cfg.DOCKER_BIN, image: cfg.SANDBOX_IMAGE, zipPath, outDir });

  // 3. Parse the manifest strictly; anything off is an error, never an implicit accept.
  let manifest: IngestManifest;
  try {
    const raw: unknown = JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf8'));
    const parsed = IngestManifestSchema.safeParse(raw);
    if (!parsed.success) return fail('validator produced an invalid manifest');
    manifest = parsed.data;
  } catch {
    return fail('validator produced no manifest');
  }

  if (manifest.status === 'rejected') {
    return { uploadId, status: 'rejected', manifest, avResult: 'not_run' };
  }

  // 4. Antivirus over the extracted tree. av.json is pre-created so it is the only writable file.
  const treeDir = join(outDir, 'tree');
  const avJsonPath = join(tmp, 'av.json');
  await writeFile(avJsonPath, '', { mode: 0o666 });
  await chmod(avJsonPath, 0o666);
  const av = await runAntivirus({
    dockerBin: cfg.DOCKER_BIN,
    image: cfg.CLAMAV_IMAGE,
    treeDir,
    avJsonPath,
    clamDbDir: cfg.CLAMAV_DB_DIR,
    clamdSockVolume: cfg.CLAMD_SOCKET_VOLUME,
    maxDbAgeDays: cfg.CLAMAV_MAX_DB_AGE_DAYS,
  });
  if (av.result === 'error') return fail(av.message);
  if (av.result === 'infected') {
    // Do not forward the file list of an infected archive.
    const rejected: IngestManifest = {
      status: 'rejected',
      rejection: { code: 'malware_detected' },
      stats: manifest.stats,
      files: [],
    };
    return { uploadId, status: 'rejected', manifest: rejected, avResult: 'infected' };
  }

  // 5. Pack and upload the snapshot. The key is built from trusted ids only.
  if (!manifest.contentHash) return fail('accepted manifest lacks a content hash');
  const tarPath = join(tmp, 'snapshot.tar.gz');
  await packTree(treeDir, tarPath);
  const snapshotKey = `tenants/${orgId}/snapshots/${randomUUID()}.tar.gz`;
  await s3.send(
    new PutObjectCommand({
      Bucket: cfg.S3_BUCKET_WORKSPACES,
      Key: snapshotKey,
      Body: createReadStream(tarPath),
      ContentLength: (await stat(tarPath)).size,
      ContentType: 'application/gzip',
    }),
  );

  return {
    uploadId,
    status: 'accepted',
    manifest,
    snapshot: {
      objectKey: snapshotKey,
      contentHash: manifest.contentHash,
      fileCount: manifest.stats.fileCount,
      totalBytes: manifest.stats.totalBytes,
    },
    avResult: 'clean',
  };
}

export async function handleJob(job: Job<IngestJobData>, cfg: WorkerConfig, s3: S3Client): Promise<void> {
  const started = Date.now();
  await mkdir(cfg.INGEST_TMP_DIR, { recursive: true, mode: 0o700 });
  const tmp = await mkdtemp(join(cfg.INGEST_TMP_DIR, 'ingest-'));
  await chmod(tmp, 0o700);
  let status = 'unknown';
  try {
    const result = await processIngest(job.data, cfg, s3, tmp);
    status = result.status;
    await postIngestResult({ baseUrl: cfg.API_INTERNAL_URL, token: job.data.jobToken, body: result });
  } finally {
    // Always clean up. Sandbox-owned files need a rootless/userns docker setup (see README).
    await rm(tmp, { recursive: true, force: true }).catch(() => {
      console.error(JSON.stringify({ msg: 'tmp cleanup failed', jobId: job.id }));
    });
    // Log ids/status/duration only; never archive file names or content.
    console.log(
      JSON.stringify({ msg: 'ingest job finished', jobId: job.id, uploadId: job.data.uploadId, status, ms: Date.now() - started }),
    );
  }
}

export function startWorker(cfg: WorkerConfig): { worker: Worker<IngestJobData>; close: () => Promise<void> } {
  const connection = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null }); // required by BullMQ workers
  const s3 = createS3(cfg);
  const worker = new Worker<IngestJobData>(INGEST_QUEUE, (job) => handleJob(job, cfg, s3), {
    connection,
    concurrency: cfg.INGEST_CONCURRENCY,
  });
  worker.on('failed', (job, e) => {
    console.error(JSON.stringify({ msg: 'ingest job failed', jobId: job?.id, error: e.name }));
  });
  return {
    worker,
    close: async () => {
      await worker.close();
      await connection.quit();
      s3.destroy();
    },
  };
}
