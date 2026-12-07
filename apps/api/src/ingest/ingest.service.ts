import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { QueueService } from '../queue/queue.service';
import { ResidencyService } from '../residency/residency.service';
import { SnapshotManifestWriter } from '../suppressions/snapshot-manifest.writer';
import { TERMINAL_UPLOAD_STATUSES } from './ingest.dto';
import type { IngestResultRequest } from './ingest.dto';

/** The worker has no user; RLS only needs a UUID-shaped user id, and audit rows use actor_type 'system'. */
export const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

const MAX_DETAIL_CHARS = 500;
const MAX_ERROR_CHARS = 500;
const HEX_SHA256_RE = /^[0-9a-f]{64}$/i;

const truncate = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

interface UploadRow {
  id: string;
  project_id: string;
  status: string;
}

@Injectable()
export class IngestService {
  private readonly logger = new Logger(IngestService.name);

  constructor(
    private readonly db: DbService,
    private readonly queue: QueueService,
    private readonly manifests: SnapshotManifestWriter,
    // Phase 7b: first stored customer data freezes the org's data region (global ResidencyModule). Optional for the old specs.
    @Optional() private readonly residency?: ResidencyService,
  ) {}

  /**
   * Records the worker's verdict for one upload. Idempotent: the worker (BullMQ retries) may report
   * the same result more than once. The row lock serialises concurrent reports.
   * token.orgId comes from the verified job token, never from the request body.
   */
  async recordResult(token: { orgId: string; uploadId: string }, body: IngestResultRequest): Promise<void> {
    // Validate the payload shape rules first (no DB needed) so bad requests never take a lock.
    this.assertConsistent(token.orgId, body);

    const newSnapshot = await this.db.withTenant({ orgId: token.orgId, userId: SYSTEM_USER_ID }, async (client) => {
      const res = await client.query<UploadRow>(
        'SELECT id, project_id, status FROM uploads WHERE id = $1 AND org_id = $2 FOR UPDATE',
        [token.uploadId, token.orgId],
      );
      const upload = res.rows[0];
      if (!upload) throw new NotFoundException('Upload not found');

      if ((TERMINAL_UPLOAD_STATUSES as readonly string[]).includes(upload.status)) {
        if (upload.status === body.status) return undefined; // replay: nothing to change
        throw new ConflictException(`Upload already ${upload.status}`);
      }
      if (upload.status === 'uploading') {
        throw new ConflictException('Upload is not finished uploading');
      }

      if (body.status === 'accepted') return this.applyAccepted(client, token.orgId, upload, body);
      if (body.status === 'rejected') await this.applyRejected(client, token.orgId, upload, body);
      else await this.applyError(client, token.orgId, upload, body);
      return undefined;
    });

    // Stack detection starts only after the snapshot is committed. The ingest verdict is already durable,
    // so an enqueue failure is logged and never fails the worker's result call. (A replayed accepted
    // result returns early above and does not re-enqueue; the jobId would dedupe it anyway.)
    if (newSnapshot) {
      await this.lockResidency(token.orgId);
      try {
        await this.queue.enqueueDetect({
          snapshotId: newSnapshot.snapshotId,
          orgId: token.orgId,
          objectKey: newSnapshot.objectKey,
        });
      } catch (err) {
        this.logger.warn(`Could not enqueue detection for snapshot ${newSnapshot.snapshotId}: ${(err as Error).message}`);
      }
    }
  }

  /** Idempotent. After commit and never fatal: the snapshot is stored; the next snapshot retries the lock. Ids only in the log. */
  private async lockResidency(orgId: string): Promise<void> {
    try {
      await this.residency?.lockRegion(orgId);
    } catch (err) {
      this.logger.warn(`Could not lock data region for org ${orgId}: ${(err as Error).name}`);
    }
  }

  /** Rules the schema cannot express on its own. Throws 400. */
  private assertConsistent(orgId: string, body: IngestResultRequest): void {
    if (body.status === 'accepted') {
      if (!body.snapshot) throw new BadRequestException('accepted result requires snapshot');
      if (!body.manifest || body.manifest.status !== 'accepted') {
        throw new BadRequestException('accepted result requires an accepted manifest');
      }
      if (body.avResult !== 'clean') throw new BadRequestException("accepted result requires avResult 'clean'");
      if (!HEX_SHA256_RE.test(body.snapshot.contentHash)) {
        throw new BadRequestException('snapshot.contentHash must be a hex sha256');
      }
      // The worker may only point at this tenant's snapshot prefix.
      if (!body.snapshot.objectKey.startsWith(`tenants/${orgId}/snapshots/`) || body.snapshot.objectKey.includes('..')) {
        throw new BadRequestException('snapshot.objectKey is outside the tenant snapshot prefix');
      }
    } else if (body.status === 'rejected') {
      if (body.avResult !== 'infected' && !body.manifest?.rejection?.code) {
        throw new BadRequestException('rejected result requires manifest.rejection.code or avResult infected');
      }
    }
  }

  private async applyAccepted(
    client: PoolClient,
    orgId: string,
    upload: UploadRow,
    body: IngestResultRequest,
  ): Promise<{ snapshotId: string; objectKey: string }> {
    const snapshot = body.snapshot!; // guaranteed by assertConsistent
    const snap = await client.query<{ id: string }>(
      `INSERT INTO snapshots (org_id, project_id, upload_id, content_hash, file_count, total_bytes, object_key)
       VALUES ($1, $2, $3, decode($4, 'hex'), $5, $6, $7)
       RETURNING id`,
      [
        orgId,
        upload.project_id,
        upload.id,
        snapshot.contentHash.toLowerCase(),
        snapshot.fileCount,
        snapshot.totalBytes,
        snapshot.objectKey,
      ],
    );
    const snapshotId = snap.rows[0]!.id;

    await client.query('UPDATE projects SET last_snapshot_id = $1, updated_at = now() WHERE id = $2 AND org_id = $3', [
      snapshotId,
      upload.project_id,
      orgId,
    ]);
    // Per-file list for the snapshot diff / incremental scans. Runs inside this transaction (savepoint inside the
    // writer) and can never fail the ingest; it must come BEFORE slimManifest strips `files` from the stored column.
    if (body.manifest?.files.length) {
      await this.manifests.record(client, { orgId, snapshotId, files: body.manifest.files });
    }
    await client.query(
      `UPDATE uploads SET status = 'accepted', manifest = $2::jsonb, updated_at = now()
       WHERE id = $1 AND org_id = $3`,
      [upload.id, JSON.stringify(slimManifest(body.manifest)), orgId],
    );
    await this.audit(client, orgId, 'upload.accepted', upload.id, {
      projectId: upload.project_id,
      snapshotId,
      fileCount: snapshot.fileCount,
      totalBytes: snapshot.totalBytes,
    });
    return { snapshotId, objectKey: snapshot.objectKey };
  }

  private async applyRejected(
    client: PoolClient,
    orgId: string,
    upload: UploadRow,
    body: IngestResultRequest,
  ): Promise<void> {
    // Malware verdict from the AV container wins over whatever the validator said.
    const infected = body.avResult === 'infected';
    const code = infected ? 'malware_detected' : body.manifest!.rejection!.code; // guaranteed by assertConsistent
    const rawDetail = body.manifest?.rejection?.detail;
    const detail = rawDetail ? truncate(rawDetail, MAX_DETAIL_CHARS) : null;

    const slim = slimManifest(body.manifest);
    await client.query(
      `UPDATE uploads
          SET status = 'rejected', rejection_code = $2, rejection_detail = $3, manifest = $4::jsonb, updated_at = now()
        WHERE id = $1 AND org_id = $5`,
      [upload.id, code, detail, slim ? JSON.stringify(slim) : null, orgId],
    );
    await this.audit(client, orgId, 'upload.rejected', upload.id, {
      projectId: upload.project_id,
      code,
      avResult: body.avResult,
    });
  }

  private async applyError(
    client: PoolClient,
    orgId: string,
    upload: UploadRow,
    body: IngestResultRequest,
  ): Promise<void> {
    // The worker's message may carry internals, so it goes into the manifest column (not user-facing
    // rejection_detail) and is truncated.
    const errorInfo = { errorMessage: truncate(body.errorMessage ?? 'unknown error', MAX_ERROR_CHARS) };
    await client.query(
      `UPDATE uploads SET status = 'error', manifest = $2::jsonb, updated_at = now() WHERE id = $1 AND org_id = $3`,
      [upload.id, JSON.stringify(errorInfo), orgId],
    );
    // No audit action is defined for 'error'; it is operational, not a security-relevant outcome.
  }

  // actor_user_id stays NULL: the worker has no user, and the all-zero id would violate the users FK.
  private async audit(
    client: PoolClient,
    orgId: string,
    action: 'upload.accepted' | 'upload.rejected',
    uploadId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
       VALUES ($1, NULL, 'system', $2, 'upload', $3, $4::jsonb)`,
      [orgId, action, uploadId, JSON.stringify(metadata)],
    );
  }
}

/** Drops the per-file list (up to 20000 entries) so uploads rows stay small; the snapshot holds the files. */
function slimManifest(manifest: IngestResultRequest['manifest']): Omit<NonNullable<IngestResultRequest['manifest']>, 'files'> | undefined {
  if (!manifest) return undefined;
  const { files: _files, ...rest } = manifest;
  return rest;
}
