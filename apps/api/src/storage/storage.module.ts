import { Module } from '@nestjs/common';
import { StorageService } from './storage.service';

/** S3-compatible object storage (MinIO locally). ConfigModule is global. */
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
