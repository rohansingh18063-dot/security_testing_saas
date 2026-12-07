import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { BillingModule } from '../billing/billing.module';
import { DbModule } from '../db/db.module';
import { QueueModule } from '../queue/queue.module';
import { AuditEventsModule } from './events/audit-events.module';
import { AuditsController } from './audits.controller';
import { AuditsService } from './audits.service';

@Module({
  imports: [DbModule, AuthModule, QueueModule, AuditEventsModule, BillingModule],
  controllers: [AuditsController],
  providers: [AuditsService],
  exports: [AuditsService], // MonitoringModule (7c) creates scheduled audits through it
})
export class AuditsModule {}
