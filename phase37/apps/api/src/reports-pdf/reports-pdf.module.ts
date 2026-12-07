import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { StorageModule } from '../storage/storage.module';
import { ReportLinkService } from '../reports/report-link.service';
import { ReportsPdfController } from './reports-pdf.controller';
import { ReportsPdfService } from './reports-pdf.service';

/**
 * PDF report creation, list, signed 5-minute link and download. Provides its own ReportLinkService instance
 * (it only needs the global ConfigService) so it does not depend on ReportsModule exporting it. ConfigModule is global.
 * Import in app.module.ts AFTER ReportsModule (see integration note).
 */
@Module({
  imports: [DbModule, AuthModule, StorageModule],
  controllers: [ReportsPdfController],
  providers: [ReportsPdfService, ReportLinkService],
  exports: [ReportsPdfService],
})
export class ReportsPdfModule {}
