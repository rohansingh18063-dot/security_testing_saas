import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import type { Env } from '../config/env.schema';
import { StorageLimitError } from './storage.errors';

export type Bucket = 'uploads' | 'workspaces' | 'reports';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(name: string, value: string): void {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new Error(`${name} must be a UUID`);
  }
}

/**
 * Object keys are built ONLY here, from validated UUIDs, so user input (filenames, paths)
 * can never influence a key.
 */
export function uploadKey(orgId: string, uploadId: string): string {
  assertUuid('orgId', orgId);
  assertUuid('uploadId', uploadId);
  return `tenants/${orgId.toLowerCase()}/uploads/${uploadId.toLowerCase()}.zip`;
}

export function snapshotKey(orgId: string, id: string): string {
  assertUuid('orgId', orgId);
  assertUuid('id', id);
  return `tenants/${orgId.toLowerCase()}/snapshots/${id.toLowerCase()}.tar.gz`;
}

@Injectable()
export class StorageService implements OnModuleDestroy {
  private readonly client: S3Client;
  private readonly buckets: Record<Bucket, string>;

  constructor(config: ConfigService<Env, true>) {
    this.client = new S3Client({
      endpoint: config.get('S3_ENDPOINT', { infer: true }),
      region: 'us-east-1', // required by the SDK; ignored by MinIO
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.get('S3_ACCESS_KEY', { infer: true }),
        secretAccessKey: config.get('S3_SECRET_KEY', { infer: true }),
      },
    });
    this.buckets = {
      uploads: config.get('S3_BUCKET_UPLOADS', { infer: true }),
      workspaces: config.get('S3_BUCKET_WORKSPACES', { infer: true }),
      reports: config.get('S3_BUCKET_REPORTS', { infer: true }),
    };
  }

  /**
   * Streams body to S3 while counting bytes and hashing. If maxBytes is exceeded the pipe is
   * destroyed with StorageLimitError, the multipart upload is aborted and any partial object
   * is deleted, then the error is rethrown.
   */
  async uploadStream(p: {
    bucket: Bucket;
    key: string;
    body: NodeJS.ReadableStream;
    maxBytes: number;
    contentType?: string;
  }): Promise<{ sizeBytes: number; sha256: string }> {
    const hash = createHash('sha256');
    let sizeBytes = 0;
    // A Transform (not a 'data' listener, which would put the stream in flowing mode and
    // steal chunks from the S3 reader) counts and hashes each chunk as it passes through.
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        sizeBytes += chunk.length;
        if (sizeBytes > p.maxBytes) {
          // Destroys the S3 body; Upload.done() rejects with this error.
          cb(new StorageLimitError(p.maxBytes));
          return;
        }
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    // Source errors (client abort, busboy truncation) must fail the upload too.
    p.body.on('error', (err: Error) => meter.destroy(err));
    p.body.pipe(meter);

    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.buckets[p.bucket],
        Key: p.key,
        Body: meter,
        ContentType: p.contentType,
      },
      queueSize: 2,
      partSize: 8 * 1024 * 1024,
      leavePartsOnError: false, // SDK aborts the multipart upload on failure
    });

    try {
      await upload.done();
    } catch (err) {
      await upload.abort().catch(() => undefined);
      await this.deleteObject(p.bucket, p.key).catch(() => undefined);
      if (sizeBytes > p.maxBytes) throw new StorageLimitError(p.maxBytes);
      throw err;
    }
    // Final size check: the last chunk may have tipped the limit after done() resolved.
    if (sizeBytes > p.maxBytes) {
      await this.deleteObject(p.bucket, p.key).catch(() => undefined);
      throw new StorageLimitError(p.maxBytes);
    }
    return { sizeBytes, sha256: hash.digest('hex') };
  }

  async getObjectStream(bucket: Bucket, key: string): Promise<NodeJS.ReadableStream> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.buckets[bucket], Key: key }),
    );
    if (!res.Body) throw new Error('Object has no body');
    return res.Body as NodeJS.ReadableStream;
  }

  async deleteObject(bucket: Bucket, key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.buckets[bucket], Key: key }));
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }
}
