import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { AuditCompareController } from './audit-compare.controller';
import { AuditCompareService } from './audit-compare.service';

// Must be added to AppModule imports (owned by the integrator).
@Module({
  imports: [DbModule, AuthModule],
  controllers: [AuditCompareController],
  providers: [AuditCompareService],
})
export class AuditCompareModule {}
