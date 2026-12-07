import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { ComplianceService } from './compliance.service';
import { StaffController } from './staff.controller';
import { StatusPublicController } from './status-public.controller';
import { StatusService } from './status.service';
import { StaffTokenGuard } from './staff-token.guard';

/**
 * Phase 7d: SOC 2 readiness evidence, public status page data, and the staff token guard.
 * Entry points: StatusPublicController (public GET), StaffController (x-staff-token). No customer-session routes here.
 * Exports the guard so SupportAccessModule reuses the same staff authentication.
 */
@Module({
  imports: [DbModule],
  controllers: [StatusPublicController, StaffController],
  providers: [ComplianceService, StatusService, StaffTokenGuard],
  exports: [StaffTokenGuard],
})
export class ComplianceModule {}
