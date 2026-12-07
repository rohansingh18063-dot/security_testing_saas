import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { FindingsEngineModule } from '../findings/findings-engine.module';
import { StorageModule } from '../storage/storage.module';
import { ApplySuppressionsHook } from './apply-suppressions.hook';
import { BaselineService } from './baseline.service';
import { SnapshotDiffController } from './snapshot-diff.controller';
import { SnapshotDiffService } from './snapshot-diff.service';
import { SnapshotManifestModule } from './snapshot-manifest.module';
import { StandardsController } from './standards.controller';
import { StandardsService } from './standards.service';
import { SuppressionsController } from './suppressions.controller';
import { SuppressionsService } from './suppressions.service';

/**
 * Phase 2 workstream D (API): suppressions, baseline, standards view, snapshot diff, and the finish hook
 * 'apply-suppressions' (order 15).
 * Add to AppModule imports (integrator). Requirements:
 * - FinishHooksModule is global (already imported in AppModule), which supplies AuditFinishHooksRegistry.
 * - FindingsEngineModule exports FindingsService, which the baseline reuses (import by path).
 * - SnapshotManifestModule (re-exported) is what IngestModule and the GitHub module import to write manifests.
 */
@Module({
  imports: [DbModule, AuthModule, StorageModule, FindingsEngineModule, SnapshotManifestModule],
  controllers: [SuppressionsController, StandardsController, SnapshotDiffController],
  providers: [SuppressionsService, BaselineService, StandardsService, SnapshotDiffService, ApplySuppressionsHook],
  exports: [SnapshotManifestModule],
})
export class SuppressionsModule {}
