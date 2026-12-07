import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { LlmModule } from '../llm/llm.module';
import { SandboxModule } from '../sandbox/sandbox.module';
import { SandboxGateService } from '../sandbox/sandbox-gate.service';
import { StorageModule } from '../storage/storage.module';
import { loadTemplatesFromDir } from './fix-templates';
import { PatchGeneratorService } from './patch-generator.service';
import { RemediationInternalController } from './remediation-internal.controller';
import { RemediationController } from './remediation.controller';
import { MODE_B_GATE, VERIFY_FIX_QUEUE } from './remediation.config';
import type { ModeBGate } from './remediation.config';
import { VerifyFixQueueService } from './verify-fix-queue.service';
import { RemediationService, TEMPLATE_REGISTRY } from './remediation.service';
import { SNAPSHOT_FILE_SOURCE, TarSnapshotFileSource } from './snapshot-file-source';

/**
 * Remediation (Phase 4, 4b-patches). Import this module in AppModule.
 *
 * Providers that other builders / the integrator OVERRIDE (see the integration note):
 *  - MODE_B_GATE      default: deny. 4a binds the real gate (flag + org opt-in + recorded G4 acknowledgement).
 *  - VERIFY_FIX_QUEUE default: unavailable (503). Bind to BullMQ on integration.
 * Module names DbModule / LlmModule / StorageModule are the ones this repo uses or the 3a builder stages; adjust to
 * the real file names on integration (TODO(pin on integration)).
 */
@Module({
  imports: [AuthModule, DbModule, StorageModule, LlmModule, SandboxModule],
  controllers: [RemediationController, RemediationInternalController],
  providers: [
    RemediationService,
    PatchGeneratorService,
    // Throws at boot when a template is invalid: a broken template must not be silently offered.
    { provide: TEMPLATE_REGISTRY, useFactory: () => loadTemplatesFromDir() },
    { provide: SNAPSHOT_FILE_SOURCE, useClass: TarSnapshotFileSource },
    // Integration plan C7. Gate G4 (flag + G4 report ref + org opt-in + recorded acknowledgement) lives in 4a's
    // SandboxGateService.isAllowed, which fails closed. The DENY_MODE_B / UNBOUND_QUEUE defaults stay in
    // remediation.config.ts for unit tests.
    {
      provide: MODE_B_GATE,
      inject: [SandboxGateService],
      useFactory: (gate: SandboxGateService): ModeBGate => ({ allowedForOrg: (orgId: string) => gate.isAllowed(orgId) }),
    },
    VerifyFixQueueService,
    { provide: VERIFY_FIX_QUEUE, useExisting: VerifyFixQueueService },
  ],
  exports: [RemediationService],
})
export class RemediationModule {}
