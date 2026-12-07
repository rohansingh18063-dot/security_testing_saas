import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { MONITORING_QUEUE, type MonitoringRescanJobData } from '@audit/shared';
import type { Env } from '../config/env.schema';
import type { RescanQueue } from './monitoring.ports';

/**
 * Producer for queue 'monitoring-rescan', same connection settings as QueueService.
 * attempts: 1 on purpose. A retry after a crash must never start a SECOND audit for the same slot; the processor is
 * idempotent through monitoring_runs (UNIQUE schedule_id+slot_at, status moved to 'started' before the audit is
 * created), and a missed slot is simply recorded as such rather than replayed.
 * TODO(pin on first install): bullmq and ioredis are already dependencies of apps/api (QueueService); no new package.
 */
@Injectable()
export class MonitoringQueueService implements RescanQueue, OnModuleDestroy {
  private readonly connection: IORedis;
  private readonly queue: Queue<MonitoringRescanJobData>;

  constructor(config: ConfigService<Env, true>) {
    this.connection = new IORedis(config.get('REDIS_URL', { infer: true }), { maxRetriesPerRequest: null });
    this.queue = new Queue<MonitoringRescanJobData>(MONITORING_QUEUE, { connection: this.connection });
  }

  async enqueue(job: MonitoringRescanJobData): Promise<void> {
    // BullMQ job ids may not contain ':'. Ids and a timestamp only: never findings, names or tokens.
    const jobId = `${job.scheduleId}-${Date.parse(job.slotAt)}`;
    await this.queue.add('rescan', job, {
      jobId,
      attempts: 1,
      removeOnComplete: { age: 86_400 },
      removeOnFail: { age: 604_800 },
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
