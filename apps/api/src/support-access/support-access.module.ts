import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { ComplianceModule } from '../compliance/compliance.module';
import { DbModule } from '../db/db.module';
import { SupportAccessController } from './support-access.controller';
import { SupportAccessService } from './support-access.service';
import { SupportStaffController } from './support-staff.controller';

/**
 * Phase 7d consent-based support access. Customer routes use the browser session (AuthModule); staff routes use
 * the staff token guard exported by ComplianceModule. The service is exported so any future staff read path must
 * call SupportAccessService.authorize() first.
 */
@Module({
  imports: [DbModule, AuthModule, ComplianceModule],
  controllers: [SupportAccessController, SupportStaffController],
  providers: [SupportAccessService],
  exports: [SupportAccessService],
})
export class SupportAccessModule {}
