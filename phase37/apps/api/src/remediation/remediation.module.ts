import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { LlmModule } from '../llm/llm.module';
import { StorageModule } from '../storage/storage.module';
import { loadTemplatesFromDir } from './fix-templates';
import { PatchGeneratorService } from './patch-generator.service';
import { RemediationInternalController } from './remediation-internal.controller';
import { RemediationController } from './remediation.controller';
import { DENY_MODE_B, MODE_B_GATE, UNBOUND_QUEUE, VERIFY_FIX_QUEUE } from './remediation.config';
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
  imports: [AuthModule, DbModule, StorageModule, LlmModule],
  controllers: [RemediationController, RemediationInternalController],
  providers: [
    RemediationService,
    PatchGeneratorService,
    // Throws at boot when a template is invalid: a broken template must not be silently offered.
    { provide: TEMPLATE_REGISTRY, useFactory: () => loadTemplatesFromDir() },
    { provide: SNAPSHOT_FILE_SOURCE, useClass: TarSnapshotFileSource },
    { provide: MODE_B_GATE, useValue: DENY_MODE_B },
    { provide: VERIFY_FIX_QUEUE, useValue: UNBOUND_QUEUE },
  ],
  exports: [RemediationService],
})
export class RemediationModule {}
