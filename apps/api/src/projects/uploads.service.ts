import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import busboy from 'busboy';
import { randomUUID } from 'node:crypto';
import { PassThrough, type Readable } from 'node:stream';
import type { Request } from 'express';
import { INGEST_LIMITS, REJECTION_INFO } from '@audit/shared';
import type { UploadDto } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { QueueService } from '../queue/queue.service';
import { StorageService } from '../storage/storage.service';
import { insertAudit, toUploadDto, UPLOAD_COLUMNS, type UploadRow } from './projects.mappers';

/** S3 key of the raw ZIP (bucket 'uploads'). Only IDs, never user-supplied names. */
export const uploadKey = (orgId: string, uploadId: string): string => `tenants/${orgId}/uploads/${uploadId}.zip`;

const MAX_FILENAME = 120;
// Multipart framing overhead allowed on top of the ZIP cap when judging Content-Length up front.
const MULTIPART_OVERHEAD = 1024 * 1024;

/**
 * Display-safe file name: basename only, no control/bidi characters, no leading dots,
 * max 120 chars, always ending in ".zip". Never used to build a path or an object key.
 */
export function sanitizeFilename(raw: unknown): string {
  let s = typeof raw === 'string' ? raw : '';
  s = s.split(/[\\/]+/).pop() ?? ''; // drop any directory part (both separators)
  // C0/C1 controls (incl. NUL) and bidi override/isolate characters.
  s = s.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '');
  s = s.replace(/^\.+/, '').trim();
  s = s.replace(/\.zip$/i, '').trim();
  s = s.slice(0, MAX_FILENAME - '.zip'.length).trim();
  return `${s || 'upload'}.zip`;
}

/** Local file header 'PK\x03\x04', or the empty-archive end record 'PK\x05\x06' (sandbox reports empty_archive). */
export function isZipMagic(head: Buffer): boolean {
  if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b) return false;
  return (head[2] === 0x03 && head[3] === 0x04) || (head[2] === 0x05 && head[3] === 0x06);
}

class FileTooLargeError extends Error {
  constructor() {
    super('file too large');
    this.name = 'FileTooLargeError';
  }
}

// Matched by name as well as instanceof so this works whichever module defines StorageLimitError.
const isLimitError = (e: unknown): boolean =>
  e instanceof FileTooLargeError || (e instanceof Error && e.name === 'StorageLimitError');

type ReceiveResult =
  | { kind: 'ok'; filename: string; sizeBytes: number; sha256: string }
  | { kind: 'not_zip'; filename: string }
  | { kind: 'too_large'; filename: string }
  | { kind: 'no_file' };

@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly queue: QueueService,
  ) {}

  /** Streams one multipart ZIP to storage and enqueues validation. Returns the 'uploaded' row. */
  async handleUpload(user: AuthUser, projectId: string, req: Request): Promise<UploadDto> {
    // Guard first: no DB row, no stream work for non-multipart or obviously oversized requests.
    if (!req.is('multipart/form-data')) {
      throw new UnsupportedMediaTypeException('Upload must be multipart/form-data');
    }
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > INGEST_LIMITS.maxZipBytes + MULTIPART_OVERHEAD) {
      throw this.tooLarge();
    }

    const ctx = { orgId: user.orgId, userId: user.userId };
    const uploadId = randomUUID();
    const objectKey = uploadKey(user.orgId, uploadId);

    // Row first ('uploading') so a crash mid-stream leaves a visible, cleanable record.
    await this.db.withTenant(ctx, async (client) => {
      // RLS hides other orgs' projects, so a foreign project id is a plain 404.
      const proj = await client.query('SELECT 1 FROM projects WHERE id = $1 AND archived_at IS NULL', [projectId]);
      if (proj.rows.length === 0) throw new NotFoundException('Project not found');
      await client.query(
        `INSERT INTO uploads (id, org_id, project_id, created_by, status, original_filename, size_bytes, object_key)
         VALUES ($1, $2, $3, $4, 'uploading', 'upload.zip', 0, $5)`,
        [uploadId, user.orgId, projectId, user.userId, objectKey],
      );
    });

    let result: ReceiveResult;
    try {
      result = await this.receive(req, objectKey);
    } catch (err) {
      if (err instanceof BadRequestException) {
        await this.markError(user, uploadId);
        throw err;
      }
      // Storage/network failure. Log the class of error only, never names or bytes.
      this.logger.error(`upload ${uploadId} stream failed: ${(err as Error)?.name ?? 'error'}`);
      await this.discardObject(objectKey);
      await this.markError(user, uploadId);
      throw new ServiceUnavailableException('Upload could not be stored. Please try again.');
    }

    switch (result.kind) {
      case 'no_file':
        await this.markError(user, uploadId);
        throw new BadRequestException("Missing file field 'file'");
      case 'not_zip':
        await this.markRejected(user, uploadId, result.filename, 'not_a_zip');
        throw new BadRequestException({ code: 'not_a_zip', message: REJECTION_INFO.not_a_zip.message });
      case 'too_large':
        await this.discardObject(objectKey);
        await this.markRejected(user, uploadId, result.filename, 'zip_too_large');
        throw this.tooLarge();
      case 'ok':
        break;
    }

    const row = await this.db.withTenant(ctx, async (client) => {
      const res = await client.query<UploadRow>(
        `UPDATE uploads u
            SET status = 'uploaded', original_filename = $2, size_bytes = $3,
                sha256 = decode($4, 'hex'), updated_at = now()
          WHERE u.id = $1
          RETURNING ${UPLOAD_COLUMNS}`,
        [uploadId, result.filename, result.sizeBytes, result.sha256],
      );
      await insertAudit(client, user, 'upload.created', 'upload', uploadId, {
        projectId,
        sizeBytes: result.sizeBytes,
      });
      return res.rows[0]!;
    });

    try {
      // Job carries IDs and the key only; the queue signs the job token itself.
      await this.queue.enqueueIngest({ uploadId, orgId: user.orgId, objectKey });
    } catch (err) {
      this.logger.error(`enqueue failed for upload ${uploadId}: ${(err as Error)?.name ?? 'error'}`);
      await this.markError(user, uploadId);
      throw new ServiceUnavailableException('Upload received but could not be queued. Please retry.');
    }
    return toUploadDto(row);
  }

  private tooLarge(): PayloadTooLargeException {
    return new PayloadTooLargeException({ code: 'zip_too_large', message: REJECTION_INFO.zip_too_large.message });
  }

  /**
   * Parses the multipart body with busboy (1 file, 0 fields, size cap), peeks the first 4 bytes
   * for the ZIP signature, and only then starts the storage upload. Rejects on storage failure.
   */
  private receive(req: Request, objectKey: string): Promise<ReceiveResult> {
    return new Promise<ReceiveResult>((resolve, reject) => {
      let bb: busboy.Busboy;
      try {
        bb = busboy({
          headers: req.headers,
          limits: { files: 1, fields: 0, fileSize: INGEST_LIMITS.maxZipBytes, parts: 2 },
        });
      } catch {
        reject(new BadRequestException('Malformed multipart body'));
        return;
      }
      let pending: Promise<ReceiveResult> | null = null;
      bb.on('file', (field, file, info) => {
        if (field !== 'file' || pending) {
          file.resume(); // discard anything but the first 'file' part
          return;
        }
        pending = this.pipeFile(file, info.filename, objectKey);
        pending.catch(() => undefined); // surfaced at 'close'; avoids an unhandled rejection meanwhile
      });
      bb.on('error', () => reject(new BadRequestException('Malformed multipart body')));
      bb.on('close', () => {
        if (!pending) resolve({ kind: 'no_file' });
        else pending.then(resolve, reject);
      });
      req.on('error', reject);
      req.pipe(bb);
    });
  }

  private pipeFile(file: Readable, rawName: string, objectKey: string): Promise<ReceiveResult> {
    return new Promise<ReceiveResult>((resolve, reject) => {
      const filename = sanitizeFilename(rawName);
      let state: 'peek' | 'upload' | 'dropped' = 'peek';
      let head = Buffer.alloc(0);
      let pass: PassThrough | undefined;
      let upload: Promise<{ sizeBytes: number; sha256: string }> | undefined;
      let limitHit = false;

      const write = (buf: Buffer): void => {
        // Respect backpressure so a slow S3 does not buffer the whole ZIP in memory.
        if (!pass!.write(buf)) {
          file.pause();
          pass!.once('drain', () => file.resume());
        }
      };

      // busboy truncates at fileSize and emits 'limit': abort the upload instead of storing a prefix.
      file.on('limit', () => {
        limitHit = true;
        pass?.destroy(new FileTooLargeError());
        file.resume();
      });
      file.on('error', reject);
      file.on('data', (chunk: Buffer) => {
        if (state === 'dropped') return;
        if (state === 'peek') {
          head = Buffer.concat([head, chunk]);
          if (head.length < 4) return;
          if (!isZipMagic(head)) {
            // Nothing is uploaded; keep draining so busboy can finish the request cleanly.
            state = 'dropped';
            resolve({ kind: 'not_zip', filename });
            return;
          }
          state = 'upload';
          pass = new PassThrough();
          pass.once('close', () => file.resume()); // never leave the source paused if the sink dies
          upload = this.storage.uploadStream({
            bucket: 'uploads',
            key: objectKey,
            body: pass,
            maxBytes: INGEST_LIMITS.maxZipBytes,
            contentType: 'application/zip',
          });
          upload.catch(() => undefined); // handled in 'end'
          write(head);
          return;
        }
        write(chunk);
      });
      file.on('end', () => {
        if (state === 'peek') {
          // Fewer than 4 bytes: cannot be a ZIP.
          resolve({ kind: 'not_zip', filename });
          return;
        }
        if (state !== 'upload' || !pass || !upload) return;
        pass.end();
        upload.then(
          (r) =>
            resolve(limitHit ? { kind: 'too_large', filename } : { kind: 'ok', filename, ...r }),
          (e) => (isLimitError(e) ? resolve({ kind: 'too_large', filename }) : reject(e)),
        );
      });
    });
  }

  private async markRejected(user: AuthUser, uploadId: string, filename: string, code: string): Promise<void> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      await client.query(
        `UPDATE uploads SET status = 'rejected', rejection_code = $2, original_filename = $3, updated_at = now()
          WHERE id = $1`,
        [uploadId, code, filename],
      );
      await insertAudit(client, user, 'upload.rejected', 'upload', uploadId, { code });
    });
  }

  private async markError(user: AuthUser, uploadId: string): Promise<void> {
    try {
      await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
        await client.query(`UPDATE uploads SET status = 'error', updated_at = now() WHERE id = $1`, [uploadId]);
      });
    } catch (err) {
      // Do not mask the original failure the caller is about to throw.
      this.logger.error(`could not mark upload ${uploadId} as error: ${(err as Error)?.name ?? 'error'}`);
    }
  }

  /** Best-effort removal of a partial/oversized object. */
  private async discardObject(objectKey: string): Promise<void> {
    try {
      await this.storage.deleteObject('uploads', objectKey);
    } catch {
      /* nothing more to do; a lifecycle rule on the bucket removes stragglers */
    }
  }
}
