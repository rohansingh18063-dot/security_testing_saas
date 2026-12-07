import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { CheckResultsService } from './check-results.service';
import { ChecksScoresHook } from './checks-scores.hook';
import { OverviewController } from './overview.controller';
import { OverviewService } from './overview.service';
import { ScoresService } from './scores.service';

// Must be added to AppModule imports (integrator). AuditFinishHooksRegistry comes from the
// global FinishHooksModule, so nothing else has to be imported here.
@Module({
  imports: [DbModule, AuthModule],
  controllers: [OverviewController],
  providers: [OverviewService, CheckResultsService, ScoresService, ChecksScoresHook],
})
export class OverviewModule {}
