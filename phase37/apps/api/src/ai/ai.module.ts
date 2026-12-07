import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { FinishHooksModule } from '../audits/finish-hooks/finish-hooks.module';
import { DbModule } from '../db/db.module';
import { LlmModule } from '../llm/llm.module';
import { AiController } from './ai.controller';
import { AiEnabledGuard } from './ai-enabled.guard';
import { AiAnnotationsRepository } from './ai-annotations.repository';
import { AiContextBuilder } from './ai-context.builder';
import { AiInternalController } from './ai-internal.controller';
import { AiQueueProducer } from './ai-queue.producer';
import { AiReadService } from './ai-read.service';
import { AiTriageHook } from './ai-triage.hook';
import { AiTriageService } from './ai-triage.service';

/**
 * Phase 3 (3c). Import in AppModule AFTER FinishHooksModule's owners and LlmModule (workstream 3a).
 * Optional providers the integrator may bind in this module's `providers` (both are @Optional, see their files):
 *   { provide: AI_SNIPPET_SOURCE, useExisting: <3b context builder> }  real code slices for prompts
 *   { provide: AI_POLICY_PORT,    useExisting: <3a policy service adapter> }  early policy skip in the finish hook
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
    AiQueueProducer,
    AiReadService,
    AiTriageService,
    AiTriageHook,
  ],
  exports: [AiAnnotationsRepository],
})
export class AiModule {}
