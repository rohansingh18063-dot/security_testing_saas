import { Readable } from 'node:stream';

// Fake Upload: drains Body like the real one would, so the byte-limit Transform runs.
const abortMock = jest.fn().mockResolvedValue(undefined);
const sendMock = jest.fn().mockResolvedValue({});

jest.mock('@aws-sdk/lib-storage', () => ({
  Upload: jest.fn().mockImplementation((opts: { params: { Body: NodeJS.ReadableStream } }) => ({
    abort: abortMock,
    done: () =>
      new Promise<void>((resolve, reject) => {
        const body = opts.params.Body;
        body.on('data', () => undefined);
        body.on('end', () => resolve());
        body.on('error', reject);
      }),
  })),
}));

jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn().mockImplementation(() => ({ send: sendMock, destroy: jest.fn() })),
  DeleteObjectCommand: jest.fn().mockImplementation((input) => ({ kind: 'delete', input })),
  GetObjectCommand: jest.fn().mockImplementation((input) => ({ kind: 'get', input })),
}));

import { StorageService, uploadKey, snapshotKey } from './storage.service';
import { StorageLimitError } from './storage.errors';

const config = {
  get: (k: string) =>
    ({
      S3_ENDPOINT: 'http://localhost:9000',
      S3_ACCESS_KEY: 'fake-access',
      S3_SECRET_KEY: 'fake-secret',
      S3_BUCKET_UPLOADS: 'uploads',
      S3_BUCKET_WORKSPACES: 'workspaces',
      S3_BUCKET_REPORTS: 'reports',
    })[k],
};

const ORG = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';

describe('StorageService.uploadStream', () => {
  let svc: StorageService;
  beforeEach(() => {
    jest.clearAllMocks();
    svc = new StorageService(config as never);
  });

  it('returns size and sha256 for a stream within the limit', async () => {
    const res = await svc.uploadStream({
      bucket: 'uploads',
      key: uploadKey(ORG, ID),
      body: Readable.from([Buffer.from('abc')]),
      maxBytes: 10,
    });
    expect(res.sizeBytes).toBe(3);
    // sha256("abc")
    expect(res.sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(abortMock).not.toHaveBeenCalled();
  });

  it('throws StorageLimitError, aborts the upload and deletes the partial object', async () => {
    await expect(
      svc.uploadStream({
        bucket: 'uploads',
        key: uploadKey(ORG, ID),
        body: Readable.from([Buffer.alloc(8), Buffer.alloc(8)]),
        maxBytes: 10,
      }),
    ).rejects.toBeInstanceOf(StorageLimitError);
    expect(abortMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'delete', input: { Bucket: 'uploads', Key: uploadKey(ORG, ID) } }),
    );
  });
});

describe('object key helpers', () => {
  it('build keys from UUIDs only', () => {
    expect(uploadKey(ORG, ID)).toBe(`tenants/${ORG}/uploads/${ID}.zip`);
    expect(snapshotKey(ORG, ID)).toBe(`tenants/${ORG}/snapshots/${ID}.tar.gz`);
  });

  it('reject non-UUID input such as path traversal', () => {
    expect(() => uploadKey(ORG, '../../etc/passwd')).toThrow();
    expect(() => snapshotKey('x/../y', ID)).toThrow();
  });
});
