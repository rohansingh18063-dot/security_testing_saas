import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { AuditFindingsController } from '../audits/audit-findings.controller';
import { AuditFindingsService } from '../audits/audit-findings.service';
import { StorageModule } from '../storage/storage.module';
import { DepsController } from './deps.controller';
import { DepsService } from './deps.service';
import { SecurityController } from './security.controller';
import { SecurityService } from './security.service';

// The audit findings read endpoint (GET /v1/audits/:id/findings) is registered here on purpose:
// AuditsModule belongs to another part of the build, and Nest allows controllers in any module.
// SecurityModule must be added to AppModule imports (owned by the integrator).
@Module({
  imports: [DbModule, AuthModule, StorageModule],
  controllers: [SecurityController, AuditFindingsController, DepsController],
  providers: [SecurityService, AuditFindingsService, DepsService],
})
export class SecurityModule {}
