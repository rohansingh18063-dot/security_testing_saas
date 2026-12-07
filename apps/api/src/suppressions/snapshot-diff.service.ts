import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  SnapshotManifestFileSchema,
  diffSnapshots,
  toSnapshotDiffResponse,
  unavailableSnapshotDiff,
  type SnapshotDiffResponse,
  type SnapshotFileEntry,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { StorageService } from '../storage/storage.service';

const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;

const unavailable = unavailableSnapshotDiff;

/**
 * Snapshot diff. The object key of a file list is ALWAYS read from snapshot_manifests (a tenant-scoped row written
 * by ingestion), never from the request; the request only names two snapshot ids, which must belong to the project
 * (RLS + explicit project filter). As a second line of defence the key must still sit under the caller's own
 * tenant prefix before it is fetched.
 * A snapshot without a recorded file list gives an "unavailable" answer, never an empty diff.
 */
@Injectable()
export class SnapshotDiffService {
  private readonly logger = new Logger(SnapshotDiffService.name);

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
  ) {}

  async diff(user: AuthUser, projectId: string, baseId?: string, headId?: string): Promise<SnapshotDiffResponse> {
    // 1. Database part (short transaction): resolve snapshots and manifest keys. No object storage call inside it.
    const resolved = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const p = await client.query<{ last_snapshot_id: string | null }>(
        'SELECT last_snapshot_id FROM projects WHERE id = $1::uuid',
        [projectId],
      );
      const project = p.rows[0];
      if (!project) throw new NotFoundException('Project not found');

      const head = headId ?? project.last_snapshot_id;
      if (head === null) throw new NotFoundException('This project has no uploads yet');
      const headRow = await client.query<{ id: string; created_at: Date }>(
        'SELECT id, created_at FROM snapshots WHERE id = $1::uuid AND project_id = $2::uuid',
        [head, projectId],
      );
      if (!headRow.rows[0]) throw new NotFoundException('Snapshot not found');

      let base = baseId ?? null;
      if (base === null) {
        // The snapshot uploaded just before the head.
        const prev = await client.query<{ id: string }>(
          `SELECT id FROM snapshots
            WHERE project_id = $1::uuid AND (created_at, id) < ($2::timestamptz, $3::uuid)
            ORDER BY created_at DESC, id DESC LIMIT 1`,
          [projectId, headRow.rows[0].created_at, head],
        );
        base = prev.rows[0]?.id ?? null;
        if (base === null) return { kind: 'none' as const, head };
      } else {
        const baseRow = await client.query('SELECT 1 FROM snapshots WHERE id = $1::uuid AND project_id = $2::uuid', [base, projectId]);
        if ((baseRow.rowCount ?? 0) === 0) throw new NotFoundException('Snapshot not found');
      }

      const m = await client.query<{ snapshot_id: string; files_object_key: string }>(
        `SELECT snapshot_id, files_object_key FROM snapshot_manifests
          WHERE snapshot_id = ANY($1::uuid[]) AND org_id = $2::uuid`,
        [[base, head], user.orgId],
      );
      const keyOf = (id: string) => m.rows.find((r) => r.snapshot_id === id)?.files_object_key ?? null;
      return { kind: 'ok' as const, base, head, baseKey: keyOf(base), headKey: keyOf(head) };
    });

    if (resolved.kind === 'none') return unavailable('no_previous_snapshot', null, resolved.head);
    const { base, head, baseKey, headKey } = resolved;
    if (baseKey === null) return unavailable('no_file_list_for_base', base, head);
    if (headKey === null) return unavailable('no_file_list_for_head', base, head);

    // 2. Read both lists (outside the transaction).
    const [a, b] = await Promise.all([this.readManifest(user.orgId, baseKey), this.readManifest(user.orgId, headKey)]);
    if (a === null || b === null) return unavailable('file_list_unreadable', base, head);
    return toSnapshotDiffResponse(base, head, diffSnapshots(a, b));
  }

  /** Null when the object is missing, too large, not JSON or not the expected shape. Never throws on bad data. */
  private async readManifest(orgId: string, key: string): Promise<SnapshotFileEntry[] | null> {
    if (!key.startsWith(`tenants/${orgId}/`) || key.includes('..')) {
      this.logger.warn('snapshot manifest key outside the tenant prefix was ignored');
      return null;
    }
    try {
      const stream = await this.storage.getObjectStream('workspaces', key);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream as AsyncIterable<Buffer | string>) {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        size += buf.length;
        if (size > MAX_MANIFEST_BYTES) return null;
        chunks.push(buf);
      }
      const parsed = SnapshotManifestFileSchema.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      return parsed.success ? parsed.data : null;
    } catch (err) {
      // Class only: error text can contain the key.
      this.logger.warn(`snapshot manifest unreadable: ${(err as Error)?.name ?? 'Error'}`);
      return null;
    }
  }
}
