import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { AI_TRIAGE_QUEUE, type AiTriageJobData } from '@audit/shared';
import type { Env } from '../config/env.schema';
import { signWorkerToken, type WorkerTokenPayload } from '../worker-auth/worker-token';
import { AI_JOB_OPTIONS, AI_JOB_START_DELAY_MS } from './ai.constants';

/**
 * Own producer for the 'ai-triage' queue (the shared QueueService is a hub file, edited only by the integrator).
 * Lazy: no Redis connection is opened until the first enqueue, so with FEATURE_AI_ENABLED off nothing connects.
 */
@Injectable()
export class AiQueueProducer implements OnModuleDestroy {
  private connection: IORedis | null = null;
  private queue: Queue<AiTriageJobData> | null = null;

  constructor(private readonly config: ConfigService<Env, true>) {}

  private getQueue(): Queue<AiTriageJobData> {
    if (!this.queue) {
      // BullMQ requires maxRetriesPerRequest null on its connections (same as QueueService).
      this.connection = new IORedis(this.config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
      this.queue = new Queue<AiTriageJobData>(AI_TRIAGE_QUEUE, { connection: this.connection });
    }
    return this.queue;
  }

  /**
   * jobId = audit id makes a re-run of the finish hook a no-op. The payload holds ids and a short-lived signed token,
   * never source text or findings. The start is delayed so the finish transaction has committed.
   */
  async enqueue(job: { orgId: string; auditId: string }): Promise<void> {
    // 'ai' is a new WorkerScope added by the integrator (workstreams 3a/3b); the cast keeps this file compiling
    // before and after that change, and signWorkerToken itself rejects a scope it does not know.
    const workerToken = signWorkerToken({ orgId: job.orgId, scope: 'ai' as WorkerTokenPayload['scope'], auditId: job.auditId });
    await this.getQueue().add(
      'ai-triage',
      { orgId: job.orgId, auditId: job.auditId, workerToken },
      { ...AI_JOB_OPTIONS, jobId: `ai-triage-${job.auditId}`, delay: AI_JOB_START_DELAY_MS },
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
    this.connection?.disconnect();
  }
}
