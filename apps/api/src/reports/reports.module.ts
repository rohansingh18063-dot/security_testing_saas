import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { StorageModule } from '../storage/storage.module';
import { ReportLinkService } from './report-link.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** Report creation, preview, signed short-lived links and downloads. ConfigModule is global. */
@Module({
  imports: [DbModule, AuthModule, StorageModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportLinkService],
  exports: [ReportsService],
})
export class ReportsModule {}
