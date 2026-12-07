import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { StorageModule } from '../storage/storage.module';
import { AuditLogService } from './audit-log.service';
import { DeletionInternalController } from './deletion-internal.controller';
import { DeletionInternalService } from './deletion-internal.service';
import { DeletionQueueService } from './deletion-queue.service';
import { OrgPolicyService } from './org-policy.service';
import { OrgSettingsController } from './org-settings.controller';
import { RetentionSchedulerService } from '../retention/retention-scheduler.service';
import { RetentionSweeperService } from './retention-sweeper.service';
import { SourceDeletionService } from './source-deletion.service';
import { SourceRetentionZeroHook } from './source-retention-zero.hook';

/**
 * Org policy, members, audit log, "Delete source now" and the deletion worker's internal endpoints.
 * StorageModule is imported per the contract but unused today: the worker deletes the objects, not the API.
 * Needs migrations 0012 and 0036 (retention_list_due_orgs) applied; the retention sweep is scheduled by
 * RetentionSchedulerService (BullMQ repeatable job). AuditFinishHooksRegistry comes from the
 * global FinishHooksModule. ConfigModule is global. QueueModule is not needed: DeletionQueueService owns the
 * producer for the 'deletion' queue.
 */
@Module({
  imports: [DbModule, AuthModule, StorageModule],
  controllers: [OrgSettingsController, DeletionInternalController],
  providers: [
    OrgPolicyService,
    AuditLogService,
    SourceDeletionService,
    DeletionQueueService,
    DeletionInternalService,
    RetentionSweeperService,
    RetentionSchedulerService,
    SourceRetentionZeroHook,
  ],
  exports: [RetentionSweeperService],
})
export class OrgSettingsModule {}
