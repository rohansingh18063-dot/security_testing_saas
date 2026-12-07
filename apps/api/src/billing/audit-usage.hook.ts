import { Injectable, OnModuleInit } from '@nestjs/common';
import { AuditFinishHooksRegistry } from '../audits/finish-hooks/audit-finish-hooks.registry';
import type { AuditFinishContext, AuditFinishHook } from '../audits/finish-hooks/audit-finish-hook';
import { UsageService } from './usage.service';

/**
 * Meters one 'audit_run' when an audit finishes with a result the customer received (completed or
 * completed_partial). failed and cancelled audits are NOT billed. Monitoring-started audits are audits too and
 * count once here (the separate 'monitoring_run' meter is informational only and never priced).
 * Runs inside the finish transaction on ctx.client; idempotent through usage_events' unique key (source = audit id).
 * Order 40: after findings promotion (10) and checks+scores (20).
 */
@Injectable()
export class AuditUsageHook implements AuditFinishHook, OnModuleInit {
  readonly name = 'billing-usage';
  readonly order = 40;

  constructor(
    private readonly registry: AuditFinishHooksRegistry,
    private readonly usage: UsageService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AuditFinishContext): Promise<void> {
    if (ctx.finalStatus !== 'completed' && ctx.finalStatus !== 'completed_partial') return;
    await this.usage.record(ctx.client, {
      orgId: ctx.orgId,
      projectId: ctx.projectId,
      meter: 'audit_run',
      quantity: 1,
      sourceId: ctx.auditId,
    });
  }
}
