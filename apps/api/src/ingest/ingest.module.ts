import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { QueueModule } from '../queue/queue.module';
import { SnapshotManifestModule } from '../suppressions/snapshot-manifest.module';
import { IngestController } from './ingest.controller';
import { IngestService } from './ingest.service';

/**
 * Worker -> API result path. Deliberately does NOT import AuthModule's SessionGuard: the controller
 * is authenticated by the signed job token. (The global CsrfGuard still runs and is opted out with @SkipCsrf.)
 */
@Module({
  imports: [DbModule, QueueModule, SnapshotManifestModule],
  controllers: [IngestController],
  providers: [IngestService],
  exports: [IngestService],
})
export class IngestModule {}
