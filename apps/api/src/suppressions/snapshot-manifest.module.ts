import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { SnapshotManifestWriter } from './snapshot-manifest.writer';

/**
 * Only the manifest writer, with no controllers, so the ingestion modules (IngestModule, the GitHub module) can
 * import it without pulling the suppressions routes. SuppressionsModule imports it as well.
 */
@Module({
  imports: [StorageModule],
  providers: [SnapshotManifestWriter],
  exports: [SnapshotManifestWriter],
})
export class SnapshotManifestModule {}
