import { Injectable, OnModuleInit } from '@nestjs/common';
import type { AuditFinishContext, AuditFinishHook } from '../audits/finish-hooks/audit-finish-hook';
import { AuditFinishHooksRegistry } from '../audits/finish-hooks/audit-finish-hooks.registry';
import { PromotionService } from './promotion.service';

/** Finish hook, order 10: promote audit_findings into the project's findings (runs before checks and scores, order 20). */
@Injectable()
export class FindingsPromotionHook implements AuditFinishHook, OnModuleInit {
  readonly name = 'findings-promotion';
  readonly order = 10;

  constructor(
    private readonly registry: AuditFinishHooksRegistry,
    private readonly promotion: PromotionService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AuditFinishContext): Promise<void> {
    await this.promotion.promote({
      client: ctx.client,
      orgId: ctx.orgId,
      auditId: ctx.auditId,
      projectId: ctx.projectId,
    });
  }
}
