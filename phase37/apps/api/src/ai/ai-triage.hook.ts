import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { AuditFinishContext, AuditFinishHook } from '../audits/finish-hooks/audit-finish-hook';
import { AuditFinishHooksRegistry } from '../audits/finish-hooks/audit-finish-hooks.registry';
import { AiAnnotationsRepository } from './ai-annotations.repository';
import { isAiEnabled } from './ai-flags';
import { AiQueueProducer } from './ai-queue.producer';

/**
 * Optional pre-check bound by the integrator to workstream 3a's policy service (its class name is not fixed by the
 * contract, so this is a port). Without a binding the hook enqueues anyway and the gateway enforces the tier gate
 * on the first call (the worker then stops with 'policy_blocked'), so a missing binding can never let content out.
 */
export const AI_POLICY_PORT = Symbol('AI_POLICY_PORT');
export interface AiPolicyPort {
  isAiAllowed(client: PoolClient, orgId: string): Promise<boolean>;
}

const FINAL_OK = new Set(['completed', 'completed_partial']);

/**
 * Finish hook, order 30: runs after findings promotion (10) and checks + scores (20), so the AI job only ever sees
 * final deterministic results. It does NOT call a model: it records a state row and enqueues the 'ai-triage' job.
 * It writes ONLY ai_triage_runs (through the repository) and never touches findings or check results.
 * Skipped (with an honest reason row) when FEATURE_AI_ENABLED is off, the audit did not finish, or policy blocks.
 */
@Injectable()
export class AiTriageHook implements AuditFinishHook, OnModuleInit {
  readonly name = 'ai-triage';
  readonly order = 30;
  private readonly logger = new Logger(AiTriageHook.name);

  constructor(
    private readonly registry: AuditFinishHooksRegistry,
    private readonly repo: AiAnnotationsRepository,
    private readonly producer: AiQueueProducer,
    @Optional() @Inject(AI_POLICY_PORT) private readonly policy?: AiPolicyPort,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AuditFinishContext): Promise<void> {
    const base = { orgId: ctx.orgId, auditId: ctx.auditId };
    if (!isAiEnabled()) {
      await this.repo.insertRun(ctx.client, { ...base, state: 'skipped', reasonCode: 'feature_disabled' });
      return;
    }
    if (!FINAL_OK.has(ctx.finalStatus)) {
      await this.repo.insertRun(ctx.client, { ...base, state: 'skipped', reasonCode: 'audit_not_final' });
      return;
    }
    if (this.policy && !(await this.policy.isAiAllowed(ctx.client, ctx.orgId))) {
      await this.repo.insertRun(ctx.client, { ...base, state: 'skipped', reasonCode: 'policy_blocked' });
      return;
    }
    try {
      await this.producer.enqueue(base);
    } catch {
      // Ids only in the log. The audit finishes normally; AI content is simply absent and the UI says why.
      this.logger.warn(`ai-triage enqueue failed (audit ${ctx.auditId})`);
      await this.repo.insertRun(ctx.client, { ...base, state: 'failed', reasonCode: 'queue_error' });
      return;
    }
    await this.repo.insertRun(ctx.client, { ...base, state: 'queued', reasonCode: null });
  }
}
