import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { RESIDENCY_CONFIG, loadResidencyConfig } from './residency.config';
import { ResidencyController } from './residency.controller';
import { ResidencyGuard } from './residency.guard';
import { ResidencyService } from './residency.service';

/**
 * Data residency (Phase 7b). Global so storage/queue/ingest code can inject ResidencyService and use ResidencyGuard.
 * DEPLOYMENT_REGION is required; a missing value stops application start (the name is reported, never a value).
 * Enforcement defaults to 'record_only' (see residency.config.ts).
 */
@Global()
@Module({
  imports: [DbModule, AuthModule],
  controllers: [ResidencyController],
  providers: [{ provide: RESIDENCY_CONFIG, useFactory: () => loadResidencyConfig() }, ResidencyService, ResidencyGuard],
  exports: [ResidencyService, ResidencyGuard, RESIDENCY_CONFIG],
})
export class ResidencyModule {}
