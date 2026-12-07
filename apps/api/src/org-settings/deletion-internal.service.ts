import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { DbService } from '../db/db.service';
import { SYSTEM_USER_ID } from '../ingest/ingest.service';
import { snapshotManifestKey } from '../suppressions/snapshot-manifest.writer';

export type DeletionObjectKind = 'upload' | 'snapshot' | 'history' | 'manifest';

export type DeletionSpecResponse = {
  deletionId: string;
  projectId: string;
  status: string;
  /** Objects still to delete. Empty when everything is already deleted (a retry after success is a no-op). */
  objects: { bucket: 'uploads' | 'workspaces'; key: string; kind: DeletionObjectKind }[];
};

export type DeletionResultResponse = { status: 'completed' | 'failed' };

/** The worker reports which keys it removed; the API only trusts keys that match this project's rows. */
export const DeletionResultSchema = z.object({
  status: z.enum(['completed', 'failed']),
  deletedKeys: z.array(z.string().min(1).max(1024)).max(100_000).default([]),
  /** Keys the worker found already absent (not an error; counted separately in the audit entry). */
  missingKeys: z.array(z.string().min(1).max(1024)).max(100_000).default([]),
  error: z.string().max(2000).optional(),
});

/** Free text from a worker: strip control characters and cap the length before it is stored. */
export function sanitizeError(raw: string | undefined): string {
  // eslint-disable-next-line no-control-regex
  const s = (raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);
  return s.length > 0 ? s : 'Deletion failed';
}

/**
 * Worker -> API side of "Delete source now". The controller has verified the token (scope 'delete') is bound to
 * `deletionId`. Object keys are read here from the uploads/snapshots rows, never from the job payload or the caller.
 * Logs carry ids and counts only.
 */
@Injectable()
export class DeletionInternalService {
  private readonly logger = new Logger(DeletionInternalService.name);

  constructor(private readonly db: DbService) {}

  /** failed -> queued. The table CHECK ties finished_at to the terminal states, so it is cleared in the same statement. */
  private async requeue(client: PoolClient, deletionId: string): Promise<void> {
    await client.query(
      `UPDATE source_deletions SET status = 'queued', error = NULL, finished_at = NULL WHERE id = $1::uuid`,
      [deletionId],
    );
  }

  async getSpec(orgId: string, deletionId: string): Promise<DeletionSpecResponse> {
    return this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      const d = await client.query<{ project_id: string; status: string }>(
        'SELECT project_id, status FROM source_deletions WHERE id = $1::uuid AND org_id = $2::uuid',
        [deletionId, orgId],
      );
      if (d.rows.length === 0) throw new NotFoundException('Deletion not found');
      const row = d.rows[0]!;
      const projectId = row.project_id;
      let status = row.status;

      if (status === 'completed') return { deletionId, projectId, status, objects: [] };

      // First fetch (or a retry after a failure) marks the deletion as running. The 0012 guard only allows
      // failed -> queued, so a retry goes through 'queued' first.
      if (status === 'failed') {
        await this.requeue(client, deletionId);
        status = 'queued';
      }
      if (status === 'queued') {
        await client.query(`UPDATE source_deletions SET status = 'running' WHERE id = $1::uuid`, [deletionId]);
        status = 'running';
      }

      const objects: DeletionSpecResponse['objects'] = [];
      const up = await client.query<{ object_key: string }>(
        'SELECT object_key FROM uploads WHERE project_id = $1::uuid AND org_id = $2::uuid AND object_deleted_at IS NULL',
        [projectId, orgId],
      );
      for (const r of up.rows) objects.push({ bucket: 'uploads', key: r.object_key, kind: 'upload' });
      // Every snapshot of the project, also ones whose workspace object is already gone: their history bundle and
      // manifest may still exist (snapshots deleted before history/manifest deletion existed). A missing object is
      // reported by the worker as missing, which is cheap and not an error.
      const sn = await client.query<{
        id: string;
        object_key: string;
        object_deleted_at: Date | string | null;
        history_object_key: string | null;
        files_object_key: string | null;
      }>(
        `SELECT s.id, s.object_key, s.object_deleted_at, s.history_object_key, m.files_object_key
           FROM snapshots s
           LEFT JOIN snapshot_manifests m ON m.snapshot_id = s.id
          WHERE s.project_id = $1::uuid AND s.org_id = $2::uuid`,
        [projectId, orgId],
      );
      const seen = new Set<string>(objects.map((o) => o.key));
      const add = (key: string | null, kind: DeletionObjectKind) => {
        if (!key || seen.has(key)) return;
        seen.add(key);
        objects.push({ bucket: 'workspaces', key, kind });
      };
      for (const r of sn.rows) {
        if (r.object_deleted_at === null) add(r.object_key, 'snapshot');
        add(r.history_object_key, 'history');
        let manifest = r.files_object_key;
        if (!manifest) {
          try {
            manifest = snapshotManifestKey(orgId, r.id); // orphan object from a rolled-back ingest
          } catch {
            manifest = null;
          }
        }
        add(manifest, 'manifest');
      }

      this.logger.log(`Deletion spec deletion=${deletionId} objects=${objects.length}`);
      return { deletionId, projectId, status, objects };
    });
  }

  /** Idempotent: a repeat after 'completed' changes nothing and answers 'completed'. */
  async reportResult(orgId: string, deletionId: string, rawBody: unknown): Promise<DeletionResultResponse> {
    const parsed = DeletionResultSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.code}`).join('; ');
      throw new BadRequestException(`Invalid request: ${details}`);
    }
    const body = parsed.data;

    return this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      // FOR UPDATE serialises two concurrent reports for the same deletion.
      const d = await client.query<{ project_id: string; status: string }>(
        'SELECT project_id, status FROM source_deletions WHERE id = $1::uuid AND org_id = $2::uuid FOR UPDATE',
        [deletionId, orgId],
      );
      if (d.rows.length === 0) throw new NotFoundException('Deletion not found');
      const row = d.rows[0]!;
      const projectId = row.project_id;
      if (row.status === 'completed') return { status: 'completed' as const };
      // failed -> completed/failed-with-new-error is not a legal transition; go through queued (see getSpec).
      if (row.status === 'failed') await this.requeue(client, deletionId);

      if (body.status === 'failed') {
        await client.query(
          `UPDATE source_deletions SET status = 'failed', error = $2::text, finished_at = now() WHERE id = $1::uuid`,
          [deletionId, sanitizeError(body.error)],
        );
        this.logger.warn(`Deletion reported failed deletion=${deletionId}`);
        return { status: 'failed' as const };
      }

      // Only rows of THIS project whose key the worker names are marked; a made-up key matches nothing.
      // A key the worker found already absent counts as removed. A snapshot is marked deleted only when its
      // workspace object AND its history bundle AND its manifest (where they exist) are all handled.
      const handled = [...new Set([...body.deletedKeys, ...body.missingKeys])];
      const counts = {
        uploads: { deleted: 0, missing: 0 },
        snapshots: { deleted: 0, missing: 0 },
        historyBundles: { deleted: 0, missing: 0 },
        manifests: { deleted: 0, missing: 0 },
      };
      if (handled.length > 0) {
        const classify = async (keys: string[]) => {
          if (keys.length === 0) return { uploads: 0, snapshots: 0, historyBundles: 0, manifests: 0 };
          const r = await client.query<{ uploads: string; snapshots: string; history: string; manifests: string }>(
            `SELECT
               (SELECT count(*) FROM uploads WHERE project_id = $1::uuid AND org_id = $2::uuid AND object_key = ANY($3::text[]))::text AS uploads,
               (SELECT count(*) FROM snapshots WHERE project_id = $1::uuid AND org_id = $2::uuid AND object_key = ANY($3::text[]))::text AS snapshots,
               (SELECT count(*) FROM snapshots WHERE project_id = $1::uuid AND org_id = $2::uuid AND history_object_key = ANY($3::text[]))::text AS history,
               (SELECT count(*) FROM snapshot_manifests m JOIN snapshots s ON s.id = m.snapshot_id
                 WHERE s.project_id = $1::uuid AND s.org_id = $2::uuid AND m.files_object_key = ANY($3::text[]))::text AS manifests`,
            [projectId, orgId, keys],
          );
          const x = r.rows[0];
          return {
            uploads: Number(x?.uploads ?? 0),
            snapshots: Number(x?.snapshots ?? 0),
            historyBundles: Number(x?.history ?? 0),
            manifests: Number(x?.manifests ?? 0),
          };
        };
        const d = await classify(body.deletedKeys);
        const m = await classify(body.missingKeys);
        counts.uploads = { deleted: d.uploads, missing: m.uploads };
        counts.snapshots = { deleted: d.snapshots, missing: m.snapshots };
        counts.historyBundles = { deleted: d.historyBundles, missing: m.historyBundles };
        counts.manifests = { deleted: d.manifests, missing: m.manifests };

        await client.query(
          `UPDATE uploads SET object_deleted_at = now()
            WHERE project_id = $1::uuid AND org_id = $2::uuid AND object_deleted_at IS NULL AND object_key = ANY($3::text[])`,
          [projectId, orgId, handled],
        );
        await client.query(
          `UPDATE snapshots s SET object_deleted_at = now()
            WHERE s.project_id = $1::uuid AND s.org_id = $2::uuid AND s.object_deleted_at IS NULL
              AND s.object_key = ANY($3::text[])
              AND (s.history_object_key IS NULL OR s.history_object_key = ANY($3::text[]))
              AND NOT EXISTS (SELECT 1 FROM snapshot_manifests m
                               WHERE m.snapshot_id = s.id AND NOT (m.files_object_key = ANY($3::text[])))`,
          [projectId, orgId, handled],
        );
      }

      // 'completed' is only believed when nothing is left undeleted.
      const left = await client.query<{ n: string }>(
        `SELECT ((SELECT count(*) FROM uploads   WHERE project_id = $1::uuid AND object_deleted_at IS NULL)
               + (SELECT count(*) FROM snapshots WHERE project_id = $1::uuid AND object_deleted_at IS NULL))::text AS n`,
        [projectId],
      );
      if (Number(left.rows[0]?.n ?? 0) > 0) {
        await client.query(
          `UPDATE source_deletions SET status = 'failed', error = 'Some objects were not reported as deleted', finished_at = now()
            WHERE id = $1::uuid`,
          [deletionId],
        );
        return { status: 'failed' as const };
      }

      await client.query(
        `UPDATE source_deletions SET status = 'completed', error = NULL, finished_at = now() WHERE id = $1::uuid`,
        [deletionId],
      );
      await client.query(
        `INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
         VALUES ($1::uuid, NULL, 'system', 'source.deleted', 'project', $2::uuid, $3::jsonb)`,
        [orgId, projectId, JSON.stringify({ deletionId, objects: body.deletedKeys.length, missing: body.missingKeys.length, counts })],
      );
      this.logger.log(`Deletion completed deletion=${deletionId} objects=${body.deletedKeys.length} missing=${body.missingKeys.length}`);
      return { status: 'completed' as const };
    });
  }
}
