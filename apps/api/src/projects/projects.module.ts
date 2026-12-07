import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { UploadsService } from './uploads.service';

@Module({
  imports: [DbModule, AuthModule, StorageModule, QueueModule],
  controllers: [ProjectsController],
  providers: [ProjectsService, UploadsService],
})
export class ProjectsModule {}
