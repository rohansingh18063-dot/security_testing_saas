import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { DELETION_QUEUE } from '@audit/shared';
import type { DeleteJobData } from '@audit/shared';
import type { Env } from '../config/env.schema';
import { signWorkerToken } from '../worker-auth/worker-token';

/**
 * Producer for the 'deletion' queue. QueueService (another workstream's file, hub-adjacent) has no method for this
 * queue, so this module owns its own producer on the same REDIS_URL. The Queue connects lazily-safe: BullMQ requires
 * maxRetriesPerRequest null on its connections.
 */
@Injectable()
export class DeletionQueueService implements OnModuleDestroy {
  private readonly connection: IORedis;
  private readonly queue: Queue<DeleteJobData>;

  constructor(config: ConfigService<Env, true>) {
    this.connection = new IORedis(config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
    this.queue = new Queue<DeleteJobData>(DELETION_QUEUE, { connection: this.connection });
  }

  /**
   * The payload carries ids and a short-lived delete-scope token only. Object keys are NOT in the payload: the worker
   * reads them from GET /v1/internal/deletions/:id/spec. jobId = deletionId keeps re-enqueue a no-op.
   */
  async enqueueDeletion(job: { deletionId: string; orgId: string; projectId: string }): Promise<void> {
    const workerToken = signWorkerToken({ orgId: job.orgId, scope: 'delete', deletionId: job.deletionId });
    const data: DeleteJobData = { ...job, workerToken };
    await this.queue.add('delete-source', data, {
      jobId: job.deletionId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { age: 86400 },
      removeOnFail: { age: 604800 },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
