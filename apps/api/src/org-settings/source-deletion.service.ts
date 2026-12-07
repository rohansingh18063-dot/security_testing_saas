import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DeleteSourceRequestSchema } from '@audit/shared';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { DeletionQueueService } from './deletion-queue.service';

/** Actor for system-requested deletions (retention sweeper, retention-zero hook). */
export const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

export type DeleteSourceResponse = { deletionId: string; status: 'queued' };

/**
 * "Delete source now": removes the raw uploaded ZIPs and extracted workspaces of one project from object storage.
 * Findings, scores and reports stay (they hold masked evidence only). Owner-only (enforced by the controller).
 */
@Injectable()
export class SourceDeletionService {
  private readonly logger = new Logger(SourceDeletionService.name);

  constructor(
    private readonly db: DbService,
    private readonly queue: DeletionQueueService,
  ) {}

  async requestDeletion(user: AuthUser, projectId: string, rawBody: unknown): Promise<DeleteSourceResponse> {
    const parsed = DeleteSourceRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      throw new BadRequestException('Invalid request: confirmName is required');
    }
    const { confirmName } = parsed.data;

    const deletionId = await this.insertRequest(user, projectId, confirmName);

    // After commit, like enqueueAuditRun: the worker must be able to see the row.
    try {
      await this.queue.enqueueDeletion({ deletionId, orgId: user.orgId, projectId });
    } catch (err) {
      this.logger.error(`Deletion enqueue failed deletion=${deletionId}: ${(err as Error).message}`);
      await this.markFailed(user, deletionId, 'Could not queue the deletion');
      throw new ServiceUnavailableException('Could not queue the deletion. Try again.');
    }
    return { deletionId, status: 'queued' };
  }

  /**
   * System-requested deletion (no user, no confirm-name): retention sweeper (reason 'retention') and the
   * retention-zero finish hook. Returns the deletion id, or null when one is already open or the project is gone.
   * Enqueues the 'deletion' job (delete-scope worker token) after commit, like the manual endpoint.
   */
  async requestSystemDeletion(
    orgId: string,
    projectId: string,
    reason: 'retention' | 'retention_zero',
  ): Promise<string | null> {
    const deletionId = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, (client) =>
      this.insertSystemRequest(client, orgId, projectId, reason),
    );
    if (deletionId === null) return null;
    await this.enqueueSystem(orgId, projectId, deletionId);
    return deletionId;
  }

  /**
   * Row part of a system deletion on a caller-supplied tenant-scoped client (the finish hook runs inside the finish
   * transaction). The 0012 unique index is the final guard against a race: ON CONFLICT DO NOTHING gives null.
   */
  async insertSystemRequest(
    client: PoolClient,
    orgId: string,
    projectId: string,
    reason: 'retention' | 'retention_zero',
  ): Promise<string | null> {
    const p = await client.query('SELECT 1 FROM projects WHERE id = $1::uuid AND org_id = $2::uuid', [projectId, orgId]);
    if (p.rows.length === 0) return null;
    const ins = await client.query<{ id: string }>(
      `INSERT INTO source_deletions (org_id, project_id, requested_by, status)
       VALUES ($1::uuid, $2::uuid, NULL, 'queued')
       ON CONFLICT DO NOTHING RETURNING id`,
      [orgId, projectId],
    );
    const id = ins.rows[0]?.id;
    if (id === undefined) return null;
    await client.query(
      `INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
       VALUES ($1::uuid, NULL, 'system', 'source.deletion_requested', 'project', $2::uuid, $3::jsonb)`,
      [orgId, projectId, JSON.stringify({ deletionId: id, reason })],
    );
    return id;
  }

  /** Enqueue after the row is committed. A failed enqueue marks the row failed so it does not block later requests. */
  async enqueueSystem(orgId: string, projectId: string, deletionId: string): Promise<void> {
    try {
      await this.queue.enqueueDeletion({ deletionId, orgId, projectId });
    } catch (err) {
      this.logger.error(`System deletion enqueue failed deletion=${deletionId}: ${(err as Error).message}`);
      await this.markFailed({ orgId, userId: SYSTEM_USER_ID }, deletionId, 'Could not queue the deletion');
    }
  }

  private async insertRequest(user: AuthUser, projectId: string, confirmName: string): Promise<string> {
    try {
      return await this.insertRequestTx(user, projectId, confirmName);
    } catch (err) {
      // 0012 has a unique index for one active deletion per project: a racing double request lands here.
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictException('A deletion is already in progress for this project');
      }
      throw err;
    }
  }

  private insertRequestTx(user: AuthUser, projectId: string, confirmName: string): Promise<string> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const p = await client.query<{ name: string }>(
        'SELECT name FROM projects WHERE id = $1::uuid AND org_id = $2::uuid',
        [projectId, user.orgId],
      );
      if (p.rows.length === 0) throw new NotFoundException('Project not found');
      // Exact, case-sensitive match: a deliberate typing step before an irreversible action. Not echoed in errors.
      if (p.rows[0]!.name !== confirmName) {
        throw new BadRequestException('The confirmation name does not match the project name');
      }

      // One deletion at a time per project; a second request while one is open is a conflict, not a duplicate row.
      const open = await client.query(
        `SELECT 1 FROM source_deletions
          WHERE project_id = $1::uuid AND status IN ('queued', 'running') LIMIT 1`,
        [projectId],
      );
      if (open.rows.length > 0) throw new ConflictException('A deletion is already in progress for this project');

      const ins = await client.query<{ id: string }>(
        `INSERT INTO source_deletions (org_id, project_id, requested_by, status)
         VALUES ($1::uuid, $2::uuid, $3::uuid, 'queued') RETURNING id`,
        [user.orgId, projectId, user.userId],
      );
      const id = ins.rows[0]!.id;
      await client.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, resource_id, metadata)
         VALUES ($1::uuid, $2::uuid, 'source.deletion_requested', 'project', $3::uuid, $4::jsonb)`,
        [user.orgId, user.userId, projectId, JSON.stringify({ deletionId: id })],
      );
      return id;
    });
  }

  private async markFailed(user: Pick<AuthUser, 'orgId' | 'userId'>, deletionId: string, error: string): Promise<void> {
    try {
      await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
        await client.query(
          `UPDATE source_deletions SET status = 'failed', error = $2::text, finished_at = now()
            WHERE id = $1::uuid AND status = 'queued'`,
          [deletionId, error],
        );
      });
    } catch (err) {
      this.logger.error(`Could not mark deletion failed deletion=${deletionId}: ${(err as Error).message}`);
    }
  }
}
