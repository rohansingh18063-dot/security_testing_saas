import { Readable } from 'node:stream';
import { Injectable, Logger } from '@nestjs/common';
import { MAX_MANIFEST_ENTRIES, type SnapshotFileEntry } from '@audit/shared';
import type { PoolClient } from 'pg';
import { StorageService } from '../storage/storage.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Hard ceiling of the stored object (50000 entries x ~1.2 KB worst case is far below this). */
const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;

/**
 * Object key of a snapshot's file list. Built ONLY from validated UUIDs (same rule as StorageService keys), under
 * the tenant prefix required by the snapshot_manifests CHECK constraint (migration 0019).
 * Bucket: 'workspaces', next to tenants/<org>/snapshots/<uuid>.tar.gz.
 */
export function snapshotManifestKey(orgId: string, snapshotId: string): string {
  if (!UUID_RE.test(orgId) || !UUID_RE.test(snapshotId)) throw new Error('orgId and snapshotId must be UUIDs');
  return `tenants/${orgId.toLowerCase()}/snapshots/${snapshotId.toLowerCase()}.files.json`;
}

/**
 * Writes the per-snapshot file list that the snapshot diff and incremental scans read. Called by the ingestion
 * flows (ZIP and GitHub) right after they insert the snapshot row, INSIDE their tenant transaction, passing that
 * transaction's client.
 *
 * Failure policy: the manifest is a convenience feature, so recording it can NEVER fail or roll back an ingest.
 * The whole step runs in a SAVEPOINT; any error rolls back only the manifest row and is logged by error class
 * (no paths, no keys). The object is uploaded before the row is inserted; if the surrounding transaction later
 * rolls back, the object is orphaned (harmless: unreachable without a row; the retention sweep removes
 * tenant objects with their snapshot prefix - see integration notes). A snapshot with no manifest simply has
 * no diff ("no file list recorded"), which the API reports honestly.
 * Idempotent: ON CONFLICT DO NOTHING (a replayed ingest result does not insert a second row).
 */
@Injectable()
export class SnapshotManifestWriter {
  private readonly logger = new Logger(SnapshotManifestWriter.name);

  constructor(private readonly storage: StorageService) {}

  /** Returns true when a manifest row exists afterwards (written now or already present). */
  async record(
    client: PoolClient,
    p: { orgId: string; snapshotId: string; files: readonly SnapshotFileEntry[] },
  ): Promise<boolean> {
    if (p.files.length > MAX_MANIFEST_ENTRIES) {
      this.logger.warn(`snapshot manifest skipped: ${p.files.length} entries exceed the cap`);
      return false;
    }
    await client.query('SAVEPOINT snapshot_manifest');
    try {
      const key = snapshotManifestKey(p.orgId, p.snapshotId);
      // Sorted and reduced to the three contract fields, so the object is deterministic and carries nothing else.
      const sorted = p.files
        .map((f) => ({ path: f.path, sha256: f.sha256, size: f.size }))
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const body = Buffer.from(JSON.stringify(sorted), 'utf8');
      await this.storage.uploadStream({
        bucket: 'workspaces',
        key,
        body: Readable.from([body]),
        maxBytes: MAX_MANIFEST_BYTES,
        contentType: 'application/json',
      });
      await client.query(
        `INSERT INTO snapshot_manifests (snapshot_id, org_id, files_object_key, file_count)
         VALUES ($1::uuid, $2::uuid, $3, $4::int)
         ON CONFLICT (snapshot_id) DO NOTHING`,
        [p.snapshotId, p.orgId, key, sorted.length],
      );
      await client.query('RELEASE SAVEPOINT snapshot_manifest');
      return true;
    } catch (err) {
      await client.query('ROLLBACK TO SAVEPOINT snapshot_manifest');
      this.logger.warn(`snapshot manifest not recorded: ${(err as Error)?.name ?? 'Error'}`);
      return false;
    }
  }
}
