import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { GithubWriteModule } from '../github-write/github-write.module';
import { SnapshotManifestModule } from '../suppressions/snapshot-manifest.module';
import { GithubAppClient } from './github-app.client';
import { GithubInternalController } from './github-internal.controller';
import { GithubInternalService } from './github-internal.service';
import { GithubSyncService } from './github-sync.service';
import { GithubController } from './github.controller';
import { GithubService } from './github.service';
import { StateService } from './state.service';
import { GithubWebhookController } from './webhook.controller';
import { GithubWebhookService } from './webhook.service';

/**
 * GitHub App integration (Phase 2). Three entry points with three different authentication schemes:
 *  - GithubController: browser session (SessionGuard) + global CSRF guard;
 *  - GithubWebhookController: public, authenticated by the HMAC signature only (needs the raw body, see its doc);
 *  - GithubInternalController: audit/github worker, authenticated by the signed worker token (scope 'github').
 * StorageModule is imported per the contract; this module does not read objects itself (the worker uploads the
 * tarball and history bundle), it only validates the object keys the worker reports.
 */
@Module({
  imports: [DbModule, AuthModule, QueueModule, StorageModule, SnapshotManifestModule, GithubWriteModule],
  controllers: [GithubController, GithubWebhookController, GithubInternalController],
  providers: [GithubAppClient, StateService, GithubService, GithubSyncService, GithubWebhookService, GithubInternalService],
  exports: [GithubSyncService],
})
export class GithubModule {}
