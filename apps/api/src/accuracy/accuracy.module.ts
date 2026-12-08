import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { ComplianceModule } from '../compliance/compliance.module';
import { DbModule } from '../db/db.module';
import { AccuracyController } from './accuracy.controller';
import { AccuracyStaffController } from './accuracy-staff.controller';
import { AccuracyService } from './accuracy.service';

/** Phase B7: stored accuracy measurements (accuracy_runs, migration 0038). Read for any signed-in user, write for staff only. */
@Module({
  imports: [DbModule, AuthModule, ComplianceModule],
  controllers: [AccuracyController, AccuracyStaffController],
  providers: [AccuracyService],
})
export class AccuracyModule {}
