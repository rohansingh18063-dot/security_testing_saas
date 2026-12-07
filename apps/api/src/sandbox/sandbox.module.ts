import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { SandboxInternalController } from './sandbox-internal.controller';
import { SandboxController } from './sandbox.controller';
import { SandboxGateGuard } from './sandbox-gate.guard';
import { SandboxGateService } from './sandbox-gate.service';
import { SandboxQueueService } from './sandbox-queue.service';
import { SandboxService } from './sandbox.service';

// Add to AppModule imports (integrator). Routes exist even when FEATURE_MODE_B_ENABLED=false: they answer
// "off" and refuse to start anything. Nothing runs customer code without the four-layer gate.
// WorkerTokenGuard and ConfigService must be resolvable here, as in GithubModule (copy its imports if needed).
@Module({
  imports: [DbModule, AuthModule],
  controllers: [SandboxController, SandboxInternalController],
  providers: [SandboxService, SandboxGateService, SandboxGateGuard, SandboxQueueService],
  exports: [SandboxGateService, SandboxService],
})
export class SandboxModule {}
