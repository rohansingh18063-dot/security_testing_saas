import { Module } from '@nestjs/common';
import { AuditsModule } from '../audits/audits.module';
import { AuthModule } from '../auth';
import { BillingModule } from '../billing/billing.module';
import { DbModule } from '../db/db.module';
import { MonitoringQueueService } from './monitoring-queue.service';
import { MonitoringRescanProcessor } from './monitoring-rescan.processor';
import { MonitoringSchedulerService } from './monitoring-scheduler.service';
import { MONITORING_AUDIT_STARTER, RESCAN_QUEUE } from './monitoring.ports';
import { MonitoringController } from './monitoring.controller';
import { MonitoringService } from './monitoring.service';
import { ScheduleAuditStarter } from './schedule-audit-starter';

/**
 * Continuous monitoring: cron-like schedules per project, queue 'monitoring-rescan', regression alerts (the
 * notifications module's finish hook compares each finished audit with the previous one).
 * Off by default (MONITORING_ENABLED=false). Needs:
 *  - AuditsModule to EXPORT AuditsService (not exported today; one-line change in integration note);
 *  - BillingModule for plan limits (PlanService) and the informational usage meter.
 * The scheduler runs in every API replica; claiming is safe across replicas (SKIP LOCKED + lease).
 */
@Module({
  imports: [DbModule, AuthModule, AuditsModule, BillingModule],
  controllers: [MonitoringController],
  providers: [
    MonitoringService,
    MonitoringSchedulerService,
    MonitoringRescanProcessor,
    MonitoringQueueService,
    ScheduleAuditStarter,
    { provide: RESCAN_QUEUE, useExisting: MonitoringQueueService },
    { provide: MONITORING_AUDIT_STARTER, useExisting: ScheduleAuditStarter },
  ],
})
export class MonitoringModule {}
