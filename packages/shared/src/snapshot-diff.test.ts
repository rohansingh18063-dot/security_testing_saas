import { describe, expect, it } from 'vitest';
import {
  SNAPSHOT_DIFF_UNAVAILABLE_MESSAGES,
  SnapshotDiffQuerySchema,
  SnapshotManifestFileSchema,
  diffSnapshots,
  snapshotDiffSummary,
  toSnapshotDiffResponse,
  unavailableSnapshotDiff,
  type SnapshotFileEntry,
} from './snapshot-diff.js';

const h = (c: string) => c.repeat(64);
const f = (path: string, c: string, size = 1): SnapshotFileEntry => ({ path, sha256: h(c), size });

describe('diffSnapshots', () => {
  it('classifies added, removed, changed and counts unchanged', () => {
    const a = [f('a.ts', '1'), f('b.ts', '2'), f('c.ts', '3')];
    const b = [f('a.ts', '1'), f('b.ts', '9'), f('d.ts', '4')];
    expect(diffSnapshots(a, b)).toEqual({ added: ['d.ts'], removed: ['c.ts'], changed: ['b.ts'], unchangedCount: 1 });
  });
  it('identical lists have no differences', () => {
    const a = [f('a.ts', '1'), f('b.ts', '2')];
    expect(diffSnapshots(a, [...a].reverse())).toEqual({ added: [], removed: [], changed: [], unchangedCount: 2 });
  });
  it('the hash decides, not the size', () => {
    expect(diffSnapshots([f('a.ts', '1', 5)], [f('a.ts', '2', 5)]).changed).toEqual(['a.ts']);
    expect(diffSnapshots([f('a.ts', '1', 5)], [f('a.ts', '1', 99)]).changed).toEqual([]);
  });
  it('output is sorted and independent of input order', () => {
    const r = diffSnapshots([], [f('z', '1'), f('a', '1'), f('m', '1')]);
    expect(r.added).toEqual(['a', 'm', 'z']);
  });
  it('a path that differs only by case is a different file', () => {
    expect(diffSnapshots([f('A.ts', '1')], [f('a.ts', '1')])).toMatchObject({ added: ['a.ts'], removed: ['A.ts'] });
  });
  it('empty vs empty', () => {
    expect(diffSnapshots([], [])).toEqual({ added: [], removed: [], changed: [], unchangedCount: 0 });
  });
});

describe('duplicate paths', () => {
  it('resolve to the greatest sha256, independent of input order', () => {
    const a = [f('x.ts', '1'), f('x.ts', '3')];
    const b = [f('x.ts', '3')];
    expect(diffSnapshots(a, b).unchangedCount).toBe(1);
    expect(diffSnapshots([...a].reverse(), b).unchangedCount).toBe(1);
  });
});

describe('response helpers', () => {
  it('ok response carries both discriminators and the full lists', () => {
    const r = toSnapshotDiffResponse('b', 'h', { added: ['a'], removed: [], changed: ['c'], unchangedCount: 7 });
    expect(r).toEqual({ status: 'ok', available: true, baseSnapshotId: 'b', headSnapshotId: 'h', added: ['a'], removed: [], changed: ['c'], unchangedCount: 7 });
    expect(snapshotDiffSummary(r)).toBe('2 files changed since the last upload.');
  });
  it('unavailable answers are never an empty diff, and reason is a plain sentence', () => {
    const noBase = unavailableSnapshotDiff('no_file_list_for_base', 'b', 'h');
    expect(noBase).toMatchObject({ status: 'no_manifest', available: false, reasonCode: 'no_file_list_for_base' });
    expect(unavailableSnapshotDiff('no_previous_snapshot', null, 'h').status).toBe('unavailable');
    expect(snapshotDiffSummary(noBase)).toBe(SNAPSHOT_DIFF_UNAVAILABLE_MESSAGES.no_file_list_for_base);
    expect(snapshotDiffSummary(toSnapshotDiffResponse('b', 'h', { added: [], removed: [], changed: [], unchangedCount: 3 }))).toMatch(/^No files changed/);
    expect(snapshotDiffSummary(toSnapshotDiffResponse('b', 'h', { added: ['a'], removed: [], changed: [], unchangedCount: 0 }))).toBe('1 file changed since the last upload.');
  });
});

describe('SnapshotDiffQuerySchema', () => {
  it('accepts optional UUIDs only', () => {
    expect(SnapshotDiffQuerySchema.safeParse({}).success).toBe(true);
    expect(SnapshotDiffQuerySchema.safeParse({ head: 'tenants/x/key' }).success).toBe(false);
  });
});

describe('SnapshotManifestFileSchema', () => {
  it('accepts well-formed entries and rejects bad hashes, negative sizes and missing fields', () => {
    expect(SnapshotManifestFileSchema.safeParse([f('a.ts', '1')]).success).toBe(true);
    expect(SnapshotManifestFileSchema.safeParse([{ path: 'a', sha256: 'zz', size: 1 }]).success).toBe(false);
    expect(SnapshotManifestFileSchema.safeParse([{ path: 'a', sha256: h('1'), size: -1 }]).success).toBe(false);
    expect(SnapshotManifestFileSchema.safeParse([{ path: 'a' }]).success).toBe(false);
    expect(SnapshotManifestFileSchema.safeParse({}).success).toBe(false);
  });
});
