import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { ReadinessController } from './readiness.controller';
import { ReadinessHook } from './readiness.hook';
import { ReadinessService } from './readiness.service';

/** Phase 6 (6a): module 21 verdict + org policy versions. Add to AppModule imports (integrator). FinishHooksModule is global. */
@Module({
  imports: [DbModule, AuthModule],
  controllers: [ReadinessController],
  providers: [ReadinessService, ReadinessHook],
})
export class ReadinessModule {}
