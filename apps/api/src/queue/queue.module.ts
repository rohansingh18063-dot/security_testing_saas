import { Module } from '@nestjs/common';
import { QueueService } from './queue.service';

/** BullMQ producers. ConfigModule is global. */
@Module({
  providers: [QueueService],
  exports: [QueueService],
})
export class QueueModule {}
