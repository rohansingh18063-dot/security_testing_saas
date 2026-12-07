import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { GithubAppClient } from '../github/github-app.client';
import { GithubWriteController } from './github-write.controller';
import { GithubWriteClient } from './github-write.client';
import { GithubWriteDeliveryService } from './github-write-delivery.service';
import { GithubWriteOptInService } from './github-write-optin.service';
import { GithubWriteWebhookService } from './github-write-webhook.service';
import { APPROVED_PATCH_SOURCE, REMEDIATION_STATE_SINK } from './approved-patch.port';
import { RemediationPatchSource, RemediationStateSink } from './remediation-patch-source';
import { SNAPSHOT_FILE_SOURCE, TarSnapshotFileSource } from '../remediation/snapshot-file-source';
import { StorageModule } from '../storage/storage.module';

/**
 * GitHub write scope (Phase 4, builder 4c). Disabled by default: every mutating path checks
 * FEATURE_REMEDIATION_WRITE_ENABLED (see write-guards.ts), so importing this module changes nothing until the flag is on.
 *
 * UPDATE: both ports are now provided by remediation-patch-source.ts (the 4b adapter). The text below is the original contract:
 *   { provide: APPROVED_PATCH_SOURCE, useClass: <4b's patch loader> }     mandatory, the module will not boot without it
 *   { provide: REMEDIATION_STATE_SINK, useClass: <4b's state updater> }   optional but needed for the UI to follow merges
 * Provide them either by 4b's module exporting the two tokens and being imported here, or with a small `register()`
 * dynamic-module wrapper. See integration/4c-github-write.md.
 *
 * GithubAppClient (live, stateless, no dependencies) is listed as a provider here because the live GithubModule does not
 * export it; a second instance is harmless. GithubWriteWebhookService is exported for the live webhook service to call.
 */
@Module({
  imports: [DbModule, AuthModule, StorageModule],
  controllers: [GithubWriteController],
  providers: [GithubAppClient, GithubWriteClient, GithubWriteOptInService, GithubWriteDeliveryService,
    GithubWriteWebhookService,
    // 4b adapters (remediation-patch-source.ts): the module boots without extra wiring.
    { provide: SNAPSHOT_FILE_SOURCE, useClass: TarSnapshotFileSource },
    { provide: APPROVED_PATCH_SOURCE, useClass: RemediationPatchSource },
    { provide: REMEDIATION_STATE_SINK, useClass: RemediationStateSink },
  ],
  exports: [GithubWriteWebhookService],
})
export class GithubWriteModule {}
