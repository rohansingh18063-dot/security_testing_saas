import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { AuditFinishContext, AuditFinishHook } from '../audits/finish-hooks/audit-finish-hook';
import { AuditFinishHooksRegistry } from '../audits/finish-hooks/audit-finish-hooks.registry';
import { SourceDeletionService } from './source-deletion.service';

/** The enqueue waits until the finish transaction has committed, so the worker can see the source_deletions row. */
export const ENQUEUE_DELAY_MS = 1500;

/**
 * Finish hook, order 30: org policy source_retention_days = 0 means "delete the raw source as soon as an audit
 * finishes". For a completed / completed_partial audit it creates the source_deletions row (inside the finish
 * transaction, on ctx.client) and enqueues the deletion job shortly after. Idempotent: an already open deletion
 * (unique index) or no undeleted source left makes it a no-op. Failed and cancelled audits keep their source.
 */
@Injectable()
export class SourceRetentionZeroHook implements AuditFinishHook, OnModuleInit {
  readonly name = 'source-retention-zero';
  readonly order = 30;
  private readonly logger = new Logger(SourceRetentionZeroHook.name);

  constructor(
    private readonly registry: AuditFinishHooksRegistry,
    private readonly deletions: SourceDeletionService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AuditFinishContext): Promise<void> {
    if (ctx.finalStatus !== 'completed' && ctx.finalStatus !== 'completed_partial') return;

    const pol = await ctx.client.query<{ source_retention_days: number }>(
      'SELECT source_retention_days FROM org_policies WHERE org_id = $1::uuid',
      [ctx.orgId],
    );
    if (pol.rows[0]?.source_retention_days !== 0) return;

    // Nothing to delete, or another audit of the project still needs the source: skip.
    const state = await ctx.client.query<{ has_source: boolean; other_active: boolean }>(
      `SELECT (EXISTS (SELECT 1 FROM snapshots WHERE project_id = $1::uuid AND object_deleted_at IS NULL)
            OR EXISTS (SELECT 1 FROM uploads   WHERE project_id = $1::uuid AND object_deleted_at IS NULL)) AS has_source,
              EXISTS (SELECT 1 FROM audits WHERE project_id = $1::uuid AND id <> $2::uuid
                       AND status IN ('created', 'queued', 'running')) AS other_active`,
      [ctx.projectId, ctx.auditId],
    );
    const s = state.rows[0];
    if (!s || !s.has_source || s.other_active) return;

    const deletionId = await this.deletions.insertSystemRequest(ctx.client, ctx.orgId, ctx.projectId, 'retention_zero');
    if (deletionId === null) return;

    const timer = setTimeout(
      () => void this.deletions.enqueueSystem(ctx.orgId, ctx.projectId, deletionId),
      ENQUEUE_DELAY_MS,
    );
    timer.unref();
    this.logger.log(`audit ${ctx.auditId}: retention 0, deletion ${deletionId} requested`);
  }
}
