import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { CloneTokenResponse, GithubIngestResultRequest } from '@audit/shared';
import { DbService } from '../db/db.service';
import { QueueService } from '../queue/queue.service';
import { ResidencyService } from '../residency/residency.service';
import { SnapshotManifestWriter } from '../suppressions/snapshot-manifest.writer';
import { GithubAppClient } from './github-app.client';
import { GithubSyncService } from './github-sync.service';
import { GITHUB_SYSTEM_USER_ID, insertGithubAudit, mapGithubError } from './github-support';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const MAX_ERROR_CHARS = 500;

const truncate = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

interface ProjectRow {
  id: string;
  source_type: string;
  default_branch: string | null;
}

/**
 * Worker-facing GitHub operations (scope 'github'). The controller has already checked that the worker token is
 * bound to the project in the request; orgId comes from the verified token, never from the body.
 */
@Injectable()
export class GithubInternalService {
  private readonly logger = new Logger(GithubInternalService.name);

  constructor(
    private readonly db: DbService,
    private readonly app: GithubAppClient,
    private readonly sync: GithubSyncService,
    private readonly queue: QueueService,
    private readonly manifests: SnapshotManifestWriter,
    // Phase 7b: first stored customer data freezes the org's data region (global ResidencyModule). Optional for the old specs.
    @Optional() private readonly residency?: ResidencyService,
  ) {}

  /**
   * Mints a short-lived installation token for ONE repository with contents:read only.
   * The token is returned to the worker and nowhere else: not stored, not logged, not put in an audit row
   * (only the fact that one was issued, with the project id).
   */
  async mintCloneToken(orgId: string, projectId: string): Promise<CloneTokenResponse> {
    const target = await this.db.withTenant({ orgId, userId: GITHUB_SYSTEM_USER_ID }, (c) =>
      this.sync.loadTarget(c, orgId, projectId),
    );
    if (!target) throw new NotFoundException('GitHub project not found');
    if (target.suspended) {
      throw new ConflictException({ code: 'github_suspended', message: 'The GitHub app is suspended for this account.' });
    }
    const repoId = Number(target.githubRepoId);
    if (!Number.isSafeInteger(repoId) || repoId <= 0) throw new Error('stored repository id is not usable');

    let minted: { token: string; expiresAt: string };
    try {
      // Restricted to the one repository; contents:read is the only permission requested (least privilege).
      // GitHub also grants read access to repository metadata implicitly for any token (assumed from the docs).
      minted = await this.app.createInstallationToken(target.installationId, {
        repositoryIds: [repoId],
        permissions: { contents: 'read' },
      });
    } catch (err) {
      return mapGithubError(err);
    }

    await this.db.withTenant({ orgId, userId: GITHUB_SYSTEM_USER_ID }, (c) =>
      insertGithubAudit(c, {
        orgId,
        userId: null,
        action: 'github.clone_token_issued',
        resourceType: 'project',
        resourceId: projectId,
        metadata: { githubRepoId: repoId },
      }),
    );
    return { token: minted.token, expiresAt: minted.expiresAt };
  }

  /** Shape rules the zod schema cannot express (they need the org id). Throws 400. */
  private assertConsistent(orgId: string, body: GithubIngestResultRequest): void {
    if (body.status !== 'accepted') {
      if (body.history) throw new BadRequestException('history is only allowed for an accepted result');
      return;
    }
    const snapshotKey = new RegExp(`^tenants/${orgId}/snapshots/${UUID}\\.tar\\.gz$`, 'i');
    if (!snapshotKey.test(body.snapshot!.objectKey)) {
      throw new BadRequestException('snapshot.objectKey is outside the tenant snapshot prefix');
    }
    if (body.history) {
      const bundleKey = new RegExp(`^tenants/${orgId}/snapshots/${UUID}\\.history\\.bundle$`, 'i');
      if (!bundleKey.test(body.history.bundleObjectKey)) {
        throw new BadRequestException('history.bundleObjectKey is outside the tenant snapshot prefix');
      }
    }
  }

  /**
   * Records the worker's verdict for one (project, commit). Idempotent, because BullMQ retries and duplicate
   * webhooks can report the same result twice: the project row lock serialises concurrent reports; an accepted
   * result is a no-op when a live snapshot for (project, commit) exists (unique index snapshots_project_commit_live_uq);
   * a rejected/error result is a no-op when the same audit row was written in the last hour.
   */
  async recordResult(orgId: string, body: GithubIngestResultRequest): Promise<void> {
    this.assertConsistent(orgId, body);

    const created = await this.db.withTenant({ orgId, userId: GITHUB_SYSTEM_USER_ID }, async (client) => {
      const res = await client.query<ProjectRow>(
        'SELECT id, source_type, default_branch FROM projects WHERE id = $1 AND org_id = $2 FOR UPDATE',
        [body.projectId, orgId],
      );
      const project = res.rows[0];
      if (!project) throw new NotFoundException('Project not found');
      if (project.source_type !== 'github') throw new ConflictException('Project is not a GitHub project');

      if (body.status === 'accepted') return this.applyAccepted(client, orgId, project, body);
      await this.applyFailure(client, orgId, project, body);
      return undefined;
    });

    // Stack detection starts only after the snapshot is committed. The ingest verdict is already durable, so an
    // enqueue failure is logged and never fails the worker's call (same rule as the ZIP ingest).
    if (created) {
      try {
        await this.residency?.lockRegion(orgId); // idempotent; never fatal
      } catch (err) {
        this.logger.warn(`Could not lock data region for org ${orgId}: ${(err as Error).name}`);
      }
      try {
        await this.queue.enqueueDetect({ snapshotId: created.snapshotId, orgId, objectKey: created.objectKey });
      } catch (err) {
        this.logger.warn(`Could not enqueue detection for snapshot ${created.snapshotId}: ${(err as Error).message}`);
      }
    }
  }

  private async applyAccepted(
    client: PoolClient,
    orgId: string,
    project: ProjectRow,
    body: GithubIngestResultRequest,
  ): Promise<{ snapshotId: string; objectKey: string } | undefined> {
    const snapshot = body.snapshot!; // guaranteed by the schema's superRefine
    const existing = await client.query(
      `SELECT id FROM snapshots
        WHERE org_id = $1 AND project_id = $2 AND commit_sha = $3 AND object_deleted_at IS NULL`,
      [orgId, project.id, body.commitSha],
    );
    if (existing.rows.length > 0) return undefined; // replay: nothing to change, nothing to re-enqueue

    const h = body.history ?? null;
    const ins = await client.query<{ id: string }>(
      `INSERT INTO snapshots
         (org_id, project_id, upload_id, content_hash, file_count, total_bytes, object_key,
          commit_sha, branch, history_object_key, history_commit_count)
       VALUES ($1, $2, NULL, decode($3, 'hex'), $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        orgId,
        project.id,
        snapshot.contentHash.toLowerCase(),
        snapshot.fileCount,
        snapshot.totalBytes,
        snapshot.objectKey,
        body.commitSha,
        // The result carries no branch, so the project's tracked branch at write time is recorded
        // (sync stores the user-chosen branch there before queueing).
        project.default_branch,
        h ? h.bundleObjectKey : null,
        h ? h.commitCount : null,
      ],
    );
    const snapshotId = ins.rows[0]!.id;
    await client.query('UPDATE projects SET last_snapshot_id = $1, updated_at = now() WHERE id = $2 AND org_id = $3', [
      snapshotId,
      project.id,
      orgId,
    ]);
    // Per-file list for the snapshot diff / incremental scans (same transaction, never fails the ingest).
    if (body.manifest?.files.length) {
      await this.manifests.record(client, { orgId, snapshotId, files: body.manifest.files });
    }
    await insertGithubAudit(client, {
      orgId,
      userId: null,
      action: 'github.snapshot_created',
      resourceType: 'project',
      resourceId: project.id,
      metadata: {
        snapshotId,
        commitSha: body.commitSha,
        fileCount: snapshot.fileCount,
        totalBytes: snapshot.totalBytes,
        // Files left out by the worker's safety checks (symlinks, special files, .git, node_modules): shown
        // honestly as "excluded", never as scanned.
        excludedCount: body.manifest?.stats.excludedCount ?? null,
        historyCommits: h ? h.commitCount : null,
        // A truncated history means the history scan covers only the most recent commits.
        historyTruncated: h ? h.truncated : null,
      },
    });
    return { snapshotId, objectKey: snapshot.objectKey };
  }

  private async applyFailure(
    client: PoolClient,
    orgId: string,
    project: ProjectRow,
    body: GithubIngestResultRequest,
  ): Promise<void> {
    const infected = body.avResult === 'infected';
    const rejected = body.status === 'rejected';
    const action = rejected ? 'github.ingest_rejected' : 'github.ingest_failed';
    // Malware verdict from the AV container wins over whatever the validator said (same rule as the ZIP ingest).
    const code = infected ? 'malware_detected' : rejected ? (body.manifest?.rejection?.code ?? 'rejected') : 'error';

    const dup = await client.query(
      `SELECT 1 FROM audit_log
        WHERE org_id = $1 AND action = $2 AND resource_id = $3 AND metadata->>'commitSha' = $4
          AND created_at > now() - interval '1 hour' LIMIT 1`,
      [orgId, action, project.id, body.commitSha],
    );
    if (dup.rows.length > 0) return;

    await insertGithubAudit(client, {
      orgId,
      userId: null,
      action,
      resourceType: 'project',
      resourceId: project.id,
      metadata: {
        commitSha: body.commitSha,
        code,
        avResult: body.avResult,
        // Worker text may carry internals: truncated, and stored only in the audit trail, never shown by this API.
        ...(rejected ? {} : { errorMessage: truncate(body.errorMessage ?? 'unknown error', MAX_ERROR_CHARS) }),
      },
    });
  }
}
