// Snapshot file-list diff (Phase 2, workstream D). Pure; used by the API (snapshot-diff endpoint), the web
// summary ("12 files changed since the last upload") and the incremental-scan planner.
// Paths come from uploaded repositories: they are text only and are never interpreted here.

import { z } from 'zod';

export interface SnapshotFileEntry {
  path: string;
  sha256: string;
  size: number;
}

export interface SnapshotDiff {
  added: string[];
  removed: string[];
  changed: string[];
  unchangedCount: number;
}

/**
 * Schema of the manifest object stored by ingestion (JSON array). Same limits as ingestion
 * (INGEST_LIMITS.maxFiles = 20000, maxPathLength = 255); the slack below only protects the reader from a
 * corrupted object, it does not widen what ingestion accepts.
 */
export const MAX_MANIFEST_ENTRIES = 50_000;
export const SnapshotFileEntrySchema = z.object({
  path: z.string().min(1).max(1000),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().nonnegative(),
});
export const SnapshotManifestFileSchema = z.array(SnapshotFileEntrySchema).max(MAX_MANIFEST_ENTRIES);

/**
 * Compares two file lists. A file is `changed` when the path exists on both sides and the sha256 differs
 * (size is informational; the hash decides). Renames show as removed + added. Output lists are sorted (UTF-16
 * code unit order), so the result is deterministic. A duplicate path inside one list resolves to the greatest
 * sha256 (manifests should never contain duplicates; ingestion rejects name collisions), so the outcome does not
 * depend on input order.
 */
export function diffSnapshots(base: SnapshotFileEntry[], head: SnapshotFileEntry[]): SnapshotDiff {
  const index = (list: SnapshotFileEntry[]): Map<string, string> => {
    const m = new Map<string, string>();
    for (const f of list) {
      const cur = m.get(f.path);
      if (cur === undefined || f.sha256 > cur) m.set(f.path, f.sha256);
    }
    return m;
  };
  const a = index(base);
  const b = index(head);

  const added: string[] = [];
  const changed: string[] = [];
  let unchangedCount = 0;
  for (const [path, sha] of b) {
    const old = a.get(path);
    if (old === undefined) added.push(path);
    else if (old !== sha) changed.push(path);
    else unchangedCount++;
  }
  const removed: string[] = [];
  for (const path of a.keys()) if (!b.has(path)) removed.push(path);

  const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  return { added: added.sort(cmp), removed: removed.sort(cmp), changed: changed.sort(cmp), unchangedCount };
}

// ------------------------------------------------------------------ API
export const SnapshotDiffQuerySchema = z
  .object({
    base: z.string().uuid().optional(),
    head: z.string().uuid().optional(),
  })
  .strict();
export type SnapshotDiffQuery = z.infer<typeof SnapshotDiffQuerySchema>;

export const SNAPSHOT_DIFF_NO_MANIFEST_MESSAGE =
  'No file list was recorded for one of the two uploads, so we cannot compare them. Uploads made before this feature have none.';

export type SnapshotDiffUnavailableReason = 'no_file_list_for_base' | 'no_file_list_for_head' | 'file_list_unreadable' | 'no_previous_snapshot';

/** Plain-language text for each unavailable reason (the web shows `reason` as is). */
export const SNAPSHOT_DIFF_UNAVAILABLE_MESSAGES: Record<SnapshotDiffUnavailableReason, string> = {
  no_file_list_for_base: 'No file list was recorded for the older upload, so we cannot compare. Uploads made before this feature have none.',
  no_file_list_for_head: 'No file list was recorded for the newer upload, so we cannot compare.',
  file_list_unreadable: 'The recorded file list could not be read, so we cannot compare.',
  no_previous_snapshot: 'This is the first upload of the project, so there is nothing to compare it with.',
};

/**
 * Wire format. `available` is what the web page reads; `status` is the contract-6 discriminator ('no_manifest'
 * = a file list is missing; 'unavailable' = the list exists but cannot be used, or there is no earlier upload).
 * Never an empty diff for "we cannot tell": that is a different statement from "nothing changed".
 * Lists are complete (at most MAX_MANIFEST_ENTRIES paths each), so counts are exactly the list lengths.
 */
export type SnapshotDiffResponse =
  | {
      status: 'ok';
      available: true;
      baseSnapshotId: string;
      headSnapshotId: string;
      added: string[];
      removed: string[];
      changed: string[];
      unchangedCount: number;
    }
  | {
      status: 'no_manifest' | 'unavailable';
      available: false;
      baseSnapshotId: string | null;
      headSnapshotId: string | null;
      /** Plain-language sentence, shown to the user as is. */
      reason: string;
      reasonCode: SnapshotDiffUnavailableReason;
    };

export function toSnapshotDiffResponse(baseSnapshotId: string, headSnapshotId: string, d: SnapshotDiff): SnapshotDiffResponse {
  return { status: 'ok', available: true, baseSnapshotId, headSnapshotId, ...d };
}

export function unavailableSnapshotDiff(
  reasonCode: SnapshotDiffUnavailableReason,
  baseSnapshotId: string | null,
  headSnapshotId: string | null,
): SnapshotDiffResponse {
  return {
    status: reasonCode === 'no_file_list_for_base' || reasonCode === 'no_file_list_for_head' ? 'no_manifest' : 'unavailable',
    available: false,
    baseSnapshotId,
    headSnapshotId,
    reason: SNAPSHOT_DIFF_UNAVAILABLE_MESSAGES[reasonCode],
    reasonCode,
  };
}

/** One sentence for the project page, e.g. "12 files changed since the last upload". */
export function snapshotDiffSummary(r: SnapshotDiffResponse): string {
  if (!r.available) return r.reason;
  const total = r.added.length + r.removed.length + r.changed.length;
  if (total === 0) return 'No files changed since the last upload.';
  return `${total} ${total === 1 ? 'file' : 'files'} changed since the last upload.`;
}
