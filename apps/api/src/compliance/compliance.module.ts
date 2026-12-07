import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { CustomerComplianceController } from './customer-compliance.controller';
import { CustomerComplianceService } from './customer-compliance.service';
import { ComplianceService } from './compliance.service';
import { StaffController } from './staff.controller';
import { StatusPublicController } from './status-public.controller';
import { StatusService } from './status.service';
import { StaffTokenGuard } from './staff-token.guard';

/**
 * Phase 7d: SOC 2 readiness evidence, public status page data, and the staff token guard.
 * Entry points: StatusPublicController (public GET), StaffController (x-staff-token). Plus CustomerComplianceController (/v1/compliance/*, owner session, permission compliance.manage).
 * Exports the guard so SupportAccessModule reuses the same staff authentication.
 */
@Module({
  imports: [DbModule, AuthModule],
  controllers: [StatusPublicController, StaffController, CustomerComplianceController],
  providers: [ComplianceService, CustomerComplianceService, StatusService, StaffTokenGuard],
  exports: [StaffTokenGuard],
})
export class ComplianceModule {}
