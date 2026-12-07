import { Injectable, OnModuleInit } from '@nestjs/common';
import { AuditFinishHooksRegistry } from '../audits/finish-hooks/audit-finish-hooks.registry';
import type { AuditFinishContext, AuditFinishHook } from '../audits/finish-hooks/audit-finish-hook';
import { detectChanges } from './change-detector';
import { decideEvents } from './notification-rules';
import { NotificationOutboxService } from './notification-outbox.service';
import { buildWebhookPayload } from './payload-builder';

/**
 * Writes outbox events when an audit finishes. Runs inside the finish transaction (order 50, after findings
 * promotion 10, checks+scores 20 and billing usage 40), so the compare data it reads already includes this audit.
 * Idempotent: dedupe key `${kind}:${auditId}` means a retried finish creates nothing twice. Failure is isolated by
 * the registry's SAVEPOINT and can never block the audit from finishing.
 * No network here: delivery happens later in the dispatcher.
 */
@Injectable()
export class AuditNotifyHook implements AuditFinishHook, OnModuleInit {
  readonly name = 'notifications';
  readonly order = 50;

  constructor(
    private readonly registry: AuditFinishHooksRegistry,
    private readonly outbox: NotificationOutboxService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AuditFinishContext): Promise<void> {
    // Cheap exit: no destinations in this org => nothing to deliver, so skip the comparison queries entirely.
    const anyDest = await ctx.client.query(`SELECT 1 FROM notification_destinations WHERE org_id = $1 AND enabled = true LIMIT 1`, [ctx.orgId]);
    if (anyDest.rows.length === 0) return;

    const change = await detectChanges(ctx.client, ctx.orgId, ctx.projectId, ctx.auditId);
    const kinds = decideEvents(ctx.finalStatus, change);
    if (kinds.length === 0) return;

    // How was this audit started? A row in monitoring_runs means the scheduler did it.
    const mon = await ctx.client.query(`SELECT 1 FROM monitoring_runs WHERE org_id = $1 AND audit_id = $2 LIMIT 1`, [ctx.orgId, ctx.auditId]);
    const trigger = mon.rows.length > 0 ? ('monitoring' as const) : ('manual' as const);
    const appBaseUrl = process.env.APP_BASE_URL?.trim() || null;

    for (const kind of kinds) {
      await this.outbox.emit(ctx.client, {
        orgId: ctx.orgId,
        kind,
        projectId: ctx.projectId,
        auditId: ctx.auditId,
        dedupeKey: `${kind}:${ctx.auditId}`,
        buildPayload: (eventId) =>
          buildWebhookPayload({
            eventId,
            kind,
            createdAt: new Date(),
            orgId: ctx.orgId,
            projectId: ctx.projectId,
            auditId: ctx.auditId,
            trigger,
            auditStatus: ctx.finalStatus,
            // null = "no earlier audit to compare with": unknown, never reported as zero.
            newFindings: change.newCounts,
            criticalFindings: change.criticalNew,
            regressedCount: change.regressedCount,
            appBaseUrl,
          }),
      });
    }
  }
}
