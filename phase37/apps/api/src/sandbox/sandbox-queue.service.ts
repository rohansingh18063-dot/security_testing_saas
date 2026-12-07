import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { SANDBOX_RUN_QUEUE, SANDBOX_LIMITS } from '@audit/shared';
import type { SandboxRunJobData } from '@audit/shared';
import { signWorkerToken } from '../worker-auth/worker-token';

/**
 * Producer for the 'sandbox-run' queue. Kept in the sandbox module (own Queue instance) so the shared
 * QueueService hub file needs no edit; the integrator may fold it into QueueService later.
 * Payload = ids + a short-lived worker token bound to ONE run. Never source, commands or user text.
 * attempts: 1 on purpose: customer code is never silently re-executed by a retry; a failure is an 'error'
 * event and a human (or a new request) decides to run again.
 */
@Injectable()
export class SandboxQueueService implements OnModuleDestroy {
  private readonly connection: IORedis;
  private readonly queue: Queue<SandboxRunJobData>;

  constructor(config: ConfigService) {
    this.connection = new IORedis(config.getOrThrow<string>('REDIS_URL'), { maxRetriesPerRequest: null });
    this.queue = new Queue<SandboxRunJobData>(SANDBOX_RUN_QUEUE, { connection: this.connection });
  }

  async enqueue(job: { runId: string; orgId: string }): Promise<void> {
    // Token must outlive the longest run plus queue wait. 'sandbox' scope + sandboxRunId are NEW fields the
    // integrator adds to WorkerScope / WorkerTokenPayload; widened here so this file compiles either way.
    const ttl = SANDBOX_LIMITS.totalWallClockSeconds + 30 * 60;
    const sandboxToken = signWorkerToken(
      { orgId: job.orgId, scope: 'sandbox', sandboxRunId: job.runId } as unknown as Parameters<typeof signWorkerToken>[0],
      ttl,
    );
    await this.queue.add(
      'sandbox-run',
      { runId: job.runId, orgId: job.orgId, sandboxToken },
      { jobId: job.runId, attempts: 1, removeOnComplete: { age: 86400 }, removeOnFail: { age: 604800 } },
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    await this.connection.quit();
  }
}
