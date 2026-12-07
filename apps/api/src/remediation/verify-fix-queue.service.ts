import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import type { VerifyFixJobData } from '@audit/shared';
import { signWorkerToken } from '../worker-auth/worker-token';
import { RemediationGateException } from './remediation.config';
import type { VerifyFixQueue } from './remediation.config';

/** Queue consumed by the audit-worker (workers/audit-worker/src/jobs/verify-fix-worker.ts). NOT 'sandbox-run' (plan C4). */
export const REMEDIATION_VERIFY_QUEUE = 'remediation-verify';

/**
 * Producer for 'remediation-verify' (integration plan C7: VERIFY_FIX_QUEUE bound to BullMQ). Own lazy Queue, so with no
 * verification request nothing connects to Redis. The payload holds ids, the Mode B decision made by the API and a
 * short-lived worker token of scope 'remediation' bound to the patch's snapshot. Never source text or diffs.
 * attempts 1: a verification is never silently re-run by a retry.
 */
@Injectable()
export class VerifyFixQueueService implements VerifyFixQueue, OnModuleDestroy {
  private connection: IORedis | null = null;
  private queue: Queue | null = null;

  constructor(private readonly config: ConfigService) {}

  private getQueue(): Queue {
    if (!this.queue) {
      this.connection = new IORedis(this.config.getOrThrow<string>('REDIS_URL'), { maxRetriesPerRequest: null });
      this.queue = new Queue(REMEDIATION_VERIFY_QUEUE, { connection: this.connection });
    }
    return this.queue;
  }

  async enqueue(job: VerifyFixJobData): Promise<void> {
    try {
      const workerToken = signWorkerToken({ orgId: job.orgId, scope: 'remediation', snapshotId: job.snapshotId }, 30 * 60);
      await this.getQueue().add(
        'verify-fix',
        { ...job, workerToken },
        { jobId: `verify-${job.patchId}-${Date.now()}`, attempts: 1, removeOnComplete: { age: 86400 }, removeOnFail: { age: 604800 } },
      );
    } catch {
      // Redis or token problem: say "unavailable", never leak the cause.
      throw new RemediationGateException('verification_unavailable', 'Verification is not available right now.');
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
    await this.connection?.quit().catch(() => undefined);
  }
}
