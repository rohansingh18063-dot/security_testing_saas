import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
// 5a's module exports KillSwitchService and LiveTargetsRepo, which the guard implementation below uses.
import { LiveTargetsModule } from '../live-targets/live-targets.module';
import { LiveResultsController } from './live-results.controller';
import { LiveResultsInternalController } from './live-results-internal.controller';
import { LiveResultsService } from './live-results.service';
import { LiveTargetGuard, LiveTargetGuardImpl } from './live-target-guard';

/**
 * Phase 5b: storage and read API for live runner results. Add to AppModule imports (integrator).
 * Harmless while FEATURE_LIVE_SCAN_ENABLED=false: ingest answers 403 and reads return an empty list.
 */
@Module({
  imports: [DbModule, AuthModule, LiveTargetsModule],
  controllers: [LiveResultsController, LiveResultsInternalController],
  providers: [LiveResultsService, LiveTargetGuardImpl, { provide: LiveTargetGuard, useExisting: LiveTargetGuardImpl }],
})
export class LiveResultsModule {}
