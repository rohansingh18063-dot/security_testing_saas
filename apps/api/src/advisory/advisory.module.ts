import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { AdvisoryAiAssistService } from './advisory-ai-assist.service';
import { AdvisoryChecksHook } from './advisory-checks.hook';
import { AdvisoryController } from './advisory.controller';
import { AdvisoryInternalController } from './advisory-internal.controller';
import { AdvisoryInternalService } from './advisory-internal.service';
import { AdvisoryService } from './advisory.service';

/**
 * Phase 6 (6a): advisory modules 14 / 17 / 18. Add to AppModule imports (integrator). Requirements:
 * - FinishHooksModule is global (AuditFinishHooksRegistry), as for ApplySuppressionsHook.
 * - WorkerTokenGuard is imported by path, as in ArchitectureModule (same imports list: DbModule, AuthModule).
 * - To enable AI assist, provide ADVISORY_LLM_PORT (adapter over LlmGatewayService) in the AppModule or a module
 *   that imports this one. Without it AI assist is a no-op even when FEATURE_AI_ENABLED=true.
 */
@Module({
  imports: [DbModule, AuthModule],
  controllers: [AdvisoryController, AdvisoryInternalController],
  providers: [AdvisoryService, AdvisoryInternalService, AdvisoryAiAssistService, AdvisoryChecksHook],
  exports: [AdvisoryAiAssistService],
})
export class AdvisoryModule {}
