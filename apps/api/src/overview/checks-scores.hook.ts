import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { AuditFinishContext, AuditFinishHook } from '../audits/finish-hooks/audit-finish-hook';
import { AuditFinishHooksRegistry } from '../audits/finish-hooks/audit-finish-hooks.registry';
import { CheckResultsService } from './check-results.service';
import { ScoresService } from './scores.service';

/**
 * Finish hook, order 20 (after findings promotion = 10): stores check_results for every planned
 * check, then the score summary computed from them. Both steps are idempotent; the registry runs
 * this inside a SAVEPOINT so a failure never blocks the audit from finishing.
 */
@Injectable()
export class ChecksScoresHook implements AuditFinishHook, OnModuleInit {
  readonly name = 'checks-and-scores';
  readonly order = 20;
  private readonly logger = new Logger(ChecksScoresHook.name);

  constructor(
    private readonly registry: AuditFinishHooksRegistry,
    private readonly checks: CheckResultsService,
    private readonly scores: ScoresService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AuditFinishContext): Promise<void> {
    const checkCount = await this.checks.deriveAndStore(ctx);
    const summary = await this.scores.computeAndStore(ctx);
    // Counts and ids only.
    this.logger.log(`audit ${ctx.auditId}: ${checkCount} checks, score summary ${summary ? 'stored' : 'skipped'}`);
  }
}
