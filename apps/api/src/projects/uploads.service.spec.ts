import {
  BadRequestException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { INGEST_LIMITS } from '@audit/shared';
import type { AuthUser } from '../auth';
import { isZipMagic, sanitizeFilename, UploadsService, uploadKey } from './uploads.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PID = '33333333-3333-4333-8333-333333333333';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

describe('sanitizeFilename', () => {
  it.each([
    ['../../x.zip', 'x.zip'],
    ['a\\b.zip', 'b.zip'],
    ['x\u0000.zip', 'x.zip'],
    ['C:\\Users\\me\\proj.ZIP', 'proj.zip'],
    ['..', 'upload.zip'],
    ['', 'upload.zip'],
    ['noext', 'noext.zip'],
    ['.hidden.zip', 'hidden.zip'],
    ['a\u202eb.zip', 'ab.zip'], // bidi override stripped
  ])('%j -> %j', (input, expected) => {
    expect(sanitizeFilename(input)).toBe(expected);
  });

  it('caps at 120 chars and keeps the .zip suffix', () => {
    const out = sanitizeFilename(`${'a'.repeat(500)}.zip`);
    expect(out.length).toBe(120);
    expect(out.endsWith('.zip')).toBe(true);
  });

  it('tolerates non-string input', () => {
    expect(sanitizeFilename(undefined)).toBe('upload.zip');
  });
});

describe('isZipMagic', () => {
  it('accepts local header and empty-archive signatures only', () => {
    expect(isZipMagic(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(isZipMagic(Buffer.from([0x50, 0x4b, 0x05, 0x06]))).toBe(true);
    expect(isZipMagic(Buffer.from('%PDF'))).toBe(false);
    expect(isZipMagic(Buffer.from([0x50, 0x4b]))).toBe(false);
  });
});

// Build a real multipart body so busboy parses it exactly as in production.
function multipart(content: Buffer, filename: string, field = 'file') {
  const boundary = '----testboundary';
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: application/zip\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { boundary, body };
}

function makeReq(content: Buffer, opts: { filename?: string; multipart?: boolean; contentLength?: number } = {}) {
  const { boundary, body } = multipart(content, opts.filename ?? 'a.zip');
  const isMultipart = opts.multipart !== false;
  const req = Readable.from([body]) as unknown as Record<string, unknown>;
  req.headers = {
    'content-type': isMultipart ? `multipart/form-data; boundary=${boundary}` : 'application/json',
    'content-length': String(opts.contentLength ?? body.length),
  };
  req.is = (t: string) => (isMultipart && t === 'multipart/form-data' ? t : false);
  return req as never;
}

function makeDeps(opts: { storageError?: Error; enqueueError?: Error; projectExists?: boolean } = {}) {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    if (sql.includes('FROM projects')) return { rows: opts.projectExists === false ? [] : [{ '?column?': 1 }] };
    if (sql.includes('RETURNING')) {
      return {
        rows: [{
          id: 'up', project_id: PID, status: 'uploaded', original_filename: 'a.zip', size_bytes: '8',
          sha256_hex: 'ff', rejection_code: null, rejection_detail: null, created_at: new Date(0),
        }],
      };
    }
    return { rows: [] };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const uploadStream = jest.fn(async (p: { bucket: string; key: string; body: NodeJS.ReadableStream; maxBytes: number }) => {
    if (opts.storageError) {
      p.body.resume();
      throw opts.storageError;
    }
    let size = 0;
    for await (const chunk of p.body) size += (chunk as Buffer).length;
    return { sizeBytes: size, sha256: 'ff'.repeat(32) };
  });
  const storage = { uploadStream, deleteObject: jest.fn(async () => undefined) };
  const enqueueIngest = jest.fn(async (_job: Record<string, unknown>) => {
    if (opts.enqueueError) throw opts.enqueueError;
  });
  const svc = new UploadsService(db as never, storage as never, { enqueueIngest } as never);
  return { svc, calls, storage, enqueueIngest, uploadStream };
}

const zipBytes = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('rest')]);
const statusUpdates = (calls: { sql: string; params?: unknown[] }[]) =>
  calls.filter((c) => c.sql.startsWith('UPDATE uploads'));

describe('UploadsService.handleUpload', () => {
  it('uploads a ZIP, stores under the id-only key, marks uploaded, audits, enqueues IDs only', async () => {
    const d = makeDeps();
    const dto = await d.svc.handleUpload(user, PID, makeReq(zipBytes, { filename: '../../evil.zip' }));
    expect(dto.status).toBe('uploaded');

    const args = d.uploadStream.mock.calls[0]![0] as { bucket: string; key: string; maxBytes: number };
    expect(args.bucket).toBe('uploads');
    expect(args.maxBytes).toBe(INGEST_LIMITS.maxZipBytes);
    // Key is built from IDs only; the client file name never reaches it.
    expect(args.key).toMatch(new RegExp(`^tenants/${ORG}/uploads/[0-9a-f-]{36}\\.zip$`));
    expect(args.key).not.toContain('evil');

    const upd = statusUpdates(d.calls).find((c) => c.sql.includes("status = 'uploaded'"))!;
    expect(upd.params![1]).toBe('evil.zip'); // sanitized display name
    expect(d.calls.some((c) => c.sql.includes('INSERT INTO audit_log') && (c.params as unknown[]).includes('upload.created'))).toBe(true);

    expect(d.enqueueIngest).toHaveBeenCalledTimes(1);
    const job = d.enqueueIngest.mock.calls[0]![0] as Record<string, unknown>;
    expect(Object.keys(job).sort()).toEqual(['objectKey', 'orgId', 'uploadId']);
    expect(job.orgId).toBe(ORG);
    expect(job.objectKey).toBe(args.key);
    expect(JSON.stringify(job)).not.toContain('evil');
  });

  it('accepts the empty-archive signature (sandbox reports empty_archive later)', async () => {
    const d = makeDeps();
    const empty = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);
    await expect(d.svc.handleUpload(user, PID, makeReq(empty))).resolves.toBeDefined();
  });

  it('rejects a non-ZIP by magic bytes: 400 not_a_zip, row rejected, nothing stored or queued', async () => {
    const d = makeDeps();
    const p = d.svc.handleUpload(user, PID, makeReq(Buffer.from('%PDF-1.7 not a zip')));
    await expect(p).rejects.toBeInstanceOf(BadRequestException);
    await expect(p).rejects.toMatchObject({ response: { code: 'not_a_zip' } });
    expect(d.uploadStream).not.toHaveBeenCalled();
    expect(d.enqueueIngest).not.toHaveBeenCalled();
    const rej = statusUpdates(d.calls).find((c) => c.sql.includes("status = 'rejected'"))!;
    expect(rej.params).toEqual(expect.arrayContaining(['not_a_zip']));
    expect(d.calls.some((c) => c.sql.includes('INSERT INTO audit_log') && (c.params as unknown[]).includes('upload.rejected'))).toBe(true);
  });

  it('rejects a file shorter than 4 bytes as not_a_zip', async () => {
    const d = makeDeps();
    await expect(d.svc.handleUpload(user, PID, makeReq(Buffer.from('PK')))).rejects.toMatchObject({
      response: { code: 'not_a_zip' },
    });
  });

  it('maps StorageLimitError to 413 zip_too_large, marks rejected, deletes the partial object', async () => {
    const limit = Object.assign(new Error('limit'), { name: 'StorageLimitError' });
    const d = makeDeps({ storageError: limit });
    const p = d.svc.handleUpload(user, PID, makeReq(zipBytes));
    await expect(p).rejects.toBeInstanceOf(PayloadTooLargeException);
    await expect(p).rejects.toMatchObject({ response: { code: 'zip_too_large' } });
    expect(d.storage.deleteObject).toHaveBeenCalledWith('uploads', expect.stringContaining(`tenants/${ORG}/uploads/`));
    expect(statusUpdates(d.calls).some((c) => c.sql.includes("status = 'rejected'") && (c.params as unknown[]).includes('zip_too_large'))).toBe(true);
    expect(d.enqueueIngest).not.toHaveBeenCalled();
  });

  it('413s on an oversized Content-Length before touching the database', async () => {
    const d = makeDeps();
    const req = makeReq(zipBytes, { contentLength: INGEST_LIMITS.maxZipBytes + 5 * 1024 * 1024 });
    await expect(d.svc.handleUpload(user, PID, req)).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(d.calls).toHaveLength(0);
  });

  it('415 for non-multipart requests, with no database work', async () => {
    const d = makeDeps();
    await expect(d.svc.handleUpload(user, PID, makeReq(zipBytes, { multipart: false }))).rejects.toBeInstanceOf(
      UnsupportedMediaTypeException,
    );
    expect(d.calls).toHaveLength(0);
  });

  it('404 when the project is not visible to the caller org (RLS)', async () => {
    const d = makeDeps({ projectExists: false });
    await expect(d.svc.handleUpload(user, PID, makeReq(zipBytes))).rejects.toBeInstanceOf(NotFoundException);
    expect(d.uploadStream).not.toHaveBeenCalled();
  });

  it('marks the upload error and returns 503 when enqueue fails', async () => {
    const d = makeDeps({ enqueueError: new Error('redis down') });
    await expect(d.svc.handleUpload(user, PID, makeReq(zipBytes))).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(statusUpdates(d.calls).some((c) => c.sql.includes("status = 'error'"))).toBe(true);
  });

  it('marks the upload error and returns 503 on a storage failure', async () => {
    const d = makeDeps({ storageError: new Error('s3 down') });
    await expect(d.svc.handleUpload(user, PID, makeReq(zipBytes))).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(statusUpdates(d.calls).some((c) => c.sql.includes("status = 'error'"))).toBe(true);
  });
});

describe('uploadKey', () => {
  it('uses the tenant prefix and ids only', () => {
    expect(uploadKey('o', 'u')).toBe('tenants/o/uploads/u.zip');
  });
});
