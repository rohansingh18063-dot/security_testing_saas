import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { FindingsController } from './findings.controller';
import { FindingsPromotionHook } from './findings-promotion.hook';
import { FindingsService } from './findings.service';
import { PromotionService } from './promotion.service';

/**
 * Findings engine: promotion of audit findings (finish hook, order 10) and the findings API.
 * Add to AppModule imports. The hook registers itself with AuditFinishHooksRegistry, which comes from
 * the global FinishHooksModule (it must be imported in AppModule too).
 * Named FindingsEngineModule because the older empty FindingsModule skeleton is still in this folder.
 */
@Module({
  imports: [DbModule, AuthModule],
  controllers: [FindingsController],
  providers: [FindingsService, PromotionService, FindingsPromotionHook],
  exports: [PromotionService, FindingsService],
})
export class FindingsEngineModule {}
