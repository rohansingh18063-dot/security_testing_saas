import { Inject, Injectable, Logger, Optional, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import type { Env } from '../config/env.schema';
import { RetentionSweeperService, type SweepSummary } from '../org-settings/retention-sweeper.service';

export const RETENTION_QUEUE = 'retention-sweep';
/** Optional DI token for a custom runtime (specs). */
export const RETENTION_RUNTIME = 'RETENTION_RUNTIME';
export const RETENTION_SCHEDULER_ID = 'retention-sweep-daily';
/** Daily at 03:17 UTC unless RETENTION_SWEEP_CRON overrides it. */
export const DEFAULT_RETENTION_CRON = '17 3 * * *';

/** Minimal surface of BullMQ's Queue and Worker, so a spec can inject fakes. */
export interface RetentionQueueLike {
  upsertJobScheduler(id: string, repeat: { pattern: string; tz?: string }, template: { name: string }): Promise<unknown>;
  close(): Promise<void>;
}
export interface RetentionWorkerLike {
  close(): Promise<void>;
}
export interface RetentionRuntime {
  createQueue(): RetentionQueueLike;
  createWorker(processor: () => Promise<SweepSummary>): RetentionWorkerLike;
  close(): void;
}

export function isValidCron(p: string): boolean {
  const parts = p.trim().split(/\s+/);
  return (parts.length === 5 || parts.length === 6) && parts.every((x) => /^[\d*/,\-?LW#A-Za-z]+$/.test(x));
}

/**
 * Schedules the retention sweep as a BullMQ repeatable job (job scheduler with a fixed id, so every API instance
 * and every restart upserts the same single schedule: no duplicates). The processor runs in this API process with
 * concurrency 1 and calls RetentionSweeperService.sweepAll, which is idempotent and capped.
 * Off in NODE_ENV=test and when RETENTION_SWEEP_ENABLED=false. Redis trouble is logged, never fatal at startup.
 */
@Injectable()
export class RetentionSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionSchedulerService.name);
  private queue?: RetentionQueueLike;
  private worker?: RetentionWorkerLike;
  private runtime?: RetentionRuntime;

  constructor(
    private readonly sweeper: RetentionSweeperService,
    private readonly config: ConfigService<Env, true>,
    @Optional() @Inject(RETENTION_RUNTIME) runtime?: RetentionRuntime,
  ) {
    this.runtime = runtime;
  }

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV === 'test' || process.env.RETENTION_SWEEP_ENABLED === 'false') return;
    await this.start();
  }

  /** Public for specs. */
  async start(): Promise<boolean> {
    const raw = process.env.RETENTION_SWEEP_CRON?.trim();
    let pattern = raw && raw.length > 0 ? raw : DEFAULT_RETENTION_CRON;
    if (!isValidCron(pattern)) {
      this.logger.warn('RETENTION_SWEEP_CRON is not a valid cron pattern; using the default');
      pattern = DEFAULT_RETENTION_CRON;
    }
    try {
      const rt = (this.runtime ??= this.defaultRuntime());
      this.queue = rt.createQueue();
      await this.queue.upsertJobScheduler(RETENTION_SCHEDULER_ID, { pattern, tz: 'UTC' }, { name: 'retention-sweep' });
      this.worker = rt.createWorker(() => this.sweeper.sweepAll());
      this.logger.log(`Retention sweep scheduled pattern="${pattern}" (UTC)`);
      return true;
    } catch (err) {
      this.logger.error(`Retention sweep could not be scheduled: ${(err as Error).message}`);
      return false;
    }
  }

  private defaultRuntime(): RetentionRuntime {
    const connection = new IORedis(this.config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
    return {
      createQueue: () => new Queue(RETENTION_QUEUE, { connection }) as unknown as RetentionQueueLike,
      createWorker: (processor) =>
        new Worker(RETENTION_QUEUE, async () => processor(), {
          connection,
          concurrency: 1,
          lockDuration: 10 * 60_000,
        }) as unknown as RetentionWorkerLike,
      close: () => connection.disconnect(),
    };
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    this.runtime?.close();
  }
}
