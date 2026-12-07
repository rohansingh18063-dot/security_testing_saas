import { describe, expect, it } from 'vitest';
import {
  INGEST_LIMITS,
  IngestManifestSchema,
  REJECTION_CODES,
  REJECTION_INFO,
} from './ingest.js';

const sha = 'a'.repeat(64);

const accepted = {
  status: 'accepted',
  stats: { fileCount: 1, totalBytes: 5, excludedCount: 0, excludedReasons: {} },
  contentHash: sha,
  files: [{ path: 'src/index.ts', size: 5, sha256: sha }],
};

describe('REJECTION_INFO', () => {
  it('has complete plain-language info for every rejection code', () => {
    for (const code of REJECTION_CODES) {
      const info = REJECTION_INFO[code];
      expect(info, code).toBeDefined();
      expect(info.title.length, code).toBeGreaterThan(0);
      expect(info.message.length, code).toBeGreaterThan(0);
      expect(info.fix.length, code).toBeGreaterThan(0);
    }
    expect(Object.keys(REJECTION_INFO).sort()).toEqual([...REJECTION_CODES].sort());
  });
});

describe('INGEST_LIMITS', () => {
  it('are all positive integers', () => {
    for (const [name, value] of Object.entries(INGEST_LIMITS)) {
      expect(Number.isInteger(value), name).toBe(true);
      expect(value, name).toBeGreaterThan(0);
    }
  });
});

describe('IngestManifestSchema', () => {
  it('accepts a valid accepted manifest', () => {
    expect(IngestManifestSchema.safeParse(accepted).success).toBe(true);
  });

  it('accepts a rejected manifest with a rejection code', () => {
    const r = IngestManifestSchema.safeParse({
      ...accepted,
      status: 'rejected',
      rejection: { code: 'path_traversal', entry: '../x' },
      files: [],
    });
    expect(r.success).toBe(true);
  });

  it('rejects a rejected manifest without rejection.code', () => {
    expect(IngestManifestSchema.safeParse({ ...accepted, status: 'rejected' }).success).toBe(false);
  });

  it('rejects an unknown rejection code', () => {
    const r = IngestManifestSchema.safeParse({
      ...accepted,
      status: 'rejected',
      rejection: { code: 'nope' },
    });
    expect(r.success).toBe(false);
  });
});
