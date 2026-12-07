import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { ArchitectureInternalController } from './architecture-internal.controller';
import { ArchitectureInternalService } from './architecture-internal.service';
import { ArchitectureController } from './architecture.controller';
import { ArchitectureService } from './architecture.service';

// Must be added to AppModule imports (integrator). WorkerTokenGuard only needs Reflector, which Nest provides; the
// worker secret is read from the environment by verifyWorkerToken, so no extra module import is needed.
@Module({
  imports: [DbModule, AuthModule],
  controllers: [ArchitectureController, ArchitectureInternalController],
  providers: [ArchitectureService, ArchitectureInternalService],
})
export class ArchitectureModule {}
