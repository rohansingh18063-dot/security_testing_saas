// Incremental scans (Phase 2, workstream D): decide WHICH files a targeted scan must look at.
// Pure functions, no I/O. Input is the file manifests of two snapshots of the same project
// (migration 0019 snapshot_manifests: JSON array of { path, sha256, size }).
//
// Dependency: '@audit/shared' must export diffSnapshots / SnapshotFileEntry (packages/shared/src/snapshot-diff.ts)
// once the integrator has added the barrel exports (see phase2/integration/d5-worker-incremental.md).
import { diffSnapshots, type SnapshotFileEntry } from '@audit/shared';
import { z } from 'zod';

/** A targeted scan above this many files is not worth it (and the file list must stay small). */
export const MAX_TARGET_FILES = 2000;
/** If more than this share of the new snapshot changed, a full scan is as cheap and simpler. */
export const MAX_CHANGED_RATIO = 0.5;
/** Hard cap on manifest size accepted from storage (the ingest limits are far below this). */
export const MAX_MANIFEST_ENTRIES = 200_000;
const MAX_PATH_LENGTH = 1024;

/**
 * True for a clean relative path with forward slashes: no leading slash, no drive letter, no backslash,
 * no empty / '.' / '..' segment, no control character (a newline would corrupt the one-path-per-line
 * target list), bounded length. Paths come from our own ingest, but they originate from an upload, so
 * they are re-checked here.
 */
export function isSafeRelativePath(p: string): boolean {
  if (typeof p !== 'string' || p.length === 0 || p.length > MAX_PATH_LENGTH) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(p)) return false;
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return false;
  return p.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

const EntrySchema = z
  .object({
    path: z.string().min(1).max(MAX_PATH_LENGTH),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size: z.number().int().nonnegative(),
  })
  .strict();

/**
 * Parse the stored manifest text. Returns null for anything that is not a well-formed manifest (the caller
 * then runs a FULL scan: a damaged manifest must never be read as "nothing changed"). Entries with unsafe
 * paths make the whole manifest invalid for the same reason.
 */
export function parseManifest(text: string): SnapshotFileEntry[] | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(json) || json.length > MAX_MANIFEST_ENTRIES) return null;
  const parsed = z.array(EntrySchema).safeParse(json);
  if (!parsed.success) return null;
  if (!parsed.data.every((e) => isSafeRelativePath(e.path))) return null;
  return parsed.data;
}

export interface ChangedFilesOptions {
  maxTargets?: number;
  maxChangedRatio?: number;
}

export type ChangedFilesPlan =
  | {
      mode: 'targeted';
      /** Added plus changed files of the new snapshot, sorted. These are the only files the scanner reads. */
      toScan: string[];
      /** Files present before and gone now. */
      removed: string[];
      /** toScan + removed: previous findings in these files are NOT carried over. */
      changedOrRemoved: ReadonlySet<string>;
      unchangedCount: number;
    }
  | { mode: 'full'; reason: 'empty_snapshot' | 'too_many_changes' | 'too_many_files' };

/**
 * Turn two manifests into a targeted-scan plan, or say 'full'. 'full' is the safe answer whenever the
 * saving would be small or the list would be large.
 * A file counts as changed when its sha256 differs (renames are one removed + one added file, see
 * diffSnapshots), so the decision depends only on content.
 */
export function planChangedFiles(
  previous: readonly SnapshotFileEntry[],
  next: readonly SnapshotFileEntry[],
  opts: ChangedFilesOptions = {},
): ChangedFilesPlan {
  const maxTargets = opts.maxTargets ?? MAX_TARGET_FILES;
  const maxRatio = opts.maxChangedRatio ?? MAX_CHANGED_RATIO;
  if (next.length === 0) return { mode: 'full', reason: 'empty_snapshot' };

  const d = diffSnapshots([...previous], [...next]);
  const toScan = [...d.added, ...d.changed].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (toScan.length > maxTargets) return { mode: 'full', reason: 'too_many_files' };
  if (toScan.length / next.length > maxRatio) return { mode: 'full', reason: 'too_many_changes' };

  return {
    mode: 'targeted',
    toScan,
    removed: d.removed,
    changedOrRemoved: new Set([...toScan, ...d.removed]),
    unchangedCount: d.unchangedCount,
  };
}
