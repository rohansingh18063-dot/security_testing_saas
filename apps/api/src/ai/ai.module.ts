import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { FinishHooksModule } from '../audits/finish-hooks/finish-hooks.module';
import { DbModule } from '../db/db.module';
import { LlmModule } from '../llm/llm.module';
import { AiController } from './ai.controller';
import { AiEnabledGuard, AiWorkerEnabledGuard } from './ai-enabled.guard';
import { AiAnnotationsRepository } from './ai-annotations.repository';
import { AiContextBuilder } from './ai-context.builder';
import { AiInternalController } from './ai-internal.controller';
import { AiQueueProducer } from './ai-queue.producer';
import { AiReadService } from './ai-read.service';
import { AiPolicyAdapter } from './ai-policy.adapter';
import { AI_POLICY_PORT, AiTriageHook } from './ai-triage.hook';
import { AiTriageService } from './ai-triage.service';

/**
 * Phase 3 (3c). Import in AppModule AFTER FinishHooksModule's owners and LlmModule (workstream 3a).
 * Optional providers the integrator may bind in this module's `providers` (both are @Optional, see their files):
 *   { provide: AI_SNIPPET_SOURCE, useExisting: <3b context builder> }  real code slices for prompts
 * AI_POLICY_PORT is bound here to AiPolicyAdapter (org opt-in + tier, same decision as the gateway) so the finish hook
 * enqueues nothing for an org with AI off; the gateway still blocks on its own (defence in depth).
 * Everything is inert while FEATURE_AI_ENABLED is false: the hook only records a 'skipped' row.
 */
@Module({
  // Names assumed from sibling modules: DbModule (DbService), LlmModule (exports LlmGatewayService, workstream 3a),
  // FinishHooksModule (AuditFinishHooksRegistry). TODO(pin on first install): confirm DbModule/LlmModule file names.
  imports: [AuthModule, DbModule, LlmModule, FinishHooksModule],
  controllers: [AiController, AiInternalController],
  providers: [
    AiAnnotationsRepository,
    AiContextBuilder,
    AiEnabledGuard,
    AiWorkerEnabledGuard,
    AiQueueProducer,
    AiReadService,
    AiTriageService,
    AiTriageHook,
    AiPolicyAdapter,
    { provide: AI_POLICY_PORT, useExisting: AiPolicyAdapter },
  ],
  exports: [AiAnnotationsRepository],
})
export class AiModule {}
