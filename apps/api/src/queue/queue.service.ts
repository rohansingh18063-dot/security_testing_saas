import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { AUDIT_RUN_QUEUE, DETECT_QUEUE, GITHUB_INGEST_QUEUE, INGEST_QUEUE } from '@audit/shared';
import type {
  AuditRunJobData,
  DetectJobData,
  GithubIngestJobData,
  IngestJobData,
  VerifyFixJobData,
} from '@audit/shared';
import type { Env } from '../config/env.schema';
import { signJobToken } from '../ingest/job-token';
import { signWorkerToken } from '../worker-auth/worker-token';

/**
 * Phase 4 (4b): re-scan + tests of an approved patch. Consumed by audit-worker (jobs/verify-fix-worker.ts, which exports the same
 * name). NOT 'sandbox-run': that queue belongs to @audit/sandbox-runner and every job there is a run bound to a sandbox token.
 * The other Phase 3-7 queues have their own lazy producers in their modules: 'ai-triage' (ai/ai-queue.producer.ts),
 * 'sandbox-run' (sandbox/sandbox-queue.service.ts), 'monitoring-rescan' (monitoring/monitoring-queue.service.ts).
 * There is no 'live-scan' queue: live runs are ordinary module runners inside 'audit-run' jobs (5b).
 */
export const REMEDIATION_VERIFY_QUEUE = 'remediation-verify';

// Same retry/retention options for every queue.
const JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 5000 },
  removeOnComplete: { age: 86400 },
  removeOnFail: { age: 604800 },
};

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly connection: IORedis;
  private readonly ingestQueue: Queue<IngestJobData>;
  private readonly detectQueue: Queue<DetectJobData>;
  private readonly auditRunQueue: Queue<AuditRunJobData>;
  private readonly githubIngestQueue: Queue<GithubIngestJobData>;
  private readonly verifyFixQueue: Queue<VerifyFixJobData & { workerToken: string }>;

  constructor(config: ConfigService<Env, true>) {
    // BullMQ requires maxRetriesPerRequest null on its connections.
    this.connection = new IORedis(config.get('REDIS_URL', { infer: true }), {
      maxRetriesPerRequest: null,
    });
    this.ingestQueue = new Queue<IngestJobData>(INGEST_QUEUE, { connection: this.connection });
    this.detectQueue = new Queue<DetectJobData>(DETECT_QUEUE, { connection: this.connection });
    this.auditRunQueue = new Queue<AuditRunJobData>(AUDIT_RUN_QUEUE, { connection: this.connection });
    this.githubIngestQueue = new Queue<GithubIngestJobData>(GITHUB_INGEST_QUEUE, { connection: this.connection });
    this.verifyFixQueue = new Queue<VerifyFixJobData & { workerToken: string }>(REMEDIATION_VERIFY_QUEUE, {
      connection: this.connection,
    });
  }

  /**
   * Payload carries only identifiers and a short-lived signed token: never source, filenames
   * or user text. jobId = uploadId makes re-enqueue a no-op (idempotent).
   */
  async enqueueIngest(job: { uploadId: string; orgId: string; objectKey: string }): Promise<void> {
    const jobToken = signJobToken({ orgId: job.orgId, uploadId: job.uploadId });
    const data: IngestJobData = {
      uploadId: job.uploadId,
      orgId: job.orgId,
      objectKey: job.objectKey,
      jobToken,
    };
    await this.ingestQueue.add('ingest', data, {
      jobId: job.uploadId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { age: 86400 },
      removeOnFail: { age: 604800 },
    });
  }

  /** Stack detection for an accepted snapshot. jobId = snapshotId makes re-enqueue a no-op. */
  async enqueueDetect(job: { snapshotId: string; orgId: string; objectKey: string }): Promise<void> {
    const workerToken = signWorkerToken({ orgId: job.orgId, scope: 'detect', snapshotId: job.snapshotId });
    const data: DetectJobData = {
      snapshotId: job.snapshotId,
      orgId: job.orgId,
      objectKey: job.objectKey,
      workerToken,
    };
    await this.detectQueue.add('detect', data, { jobId: job.snapshotId, ...JOB_OPTIONS });
  }

  /** Runs one audit. Called after the creating transaction commits. jobId = auditId keeps it idempotent. */
  async enqueueAuditRun(job: { auditId: string; orgId: string }): Promise<void> {
    const workerToken = signWorkerToken({ orgId: job.orgId, scope: 'audit', auditId: job.auditId });
    const data: AuditRunJobData = { auditId: job.auditId, orgId: job.orgId, workerToken };
    await this.auditRunQueue.add('audit-run', data, { jobId: job.auditId, ...JOB_OPTIONS });
  }

  /**
   * One GitHub download. Carries ids and a short-lived scope-'github' worker token bound to the project; the clone
   * token is NOT in the job (the worker fetches it from the API right before cloning).
   * jobId = project + commit + a 5 minute bucket: it collapses a double click / push storm for the same commit, but a
   * failed or finished job does not block a retry later. (BullMQ custom job ids must not contain ':'.)
   * installationId is OUR installation row uuid (the worker does not need GitHub's id).
   */
  async enqueueGithubIngest(job: {
    projectId: string;
    orgId: string;
    installationId: string;
    repoFullName: string;
    commitSha: string;
    wantHistory?: boolean;
  }): Promise<void> {
    const workerToken = signWorkerToken({ orgId: job.orgId, scope: 'github', projectId: job.projectId });
    const data: GithubIngestJobData = { ...job, workerToken };
    const bucket = Math.floor(Date.now() / 300_000);
    await this.githubIngestQueue.add('github-ingest', data, {
      jobId: `${job.projectId}-${job.commitSha}-${bucket}`,
      ...JOB_OPTIONS,
    });
  }

  /**
   * Verify one approved patch. Data = ids, the API's Mode B decision and a short-lived 'remediation' token bound to the
   * patch's snapshot; never the diff or any source text (the worker fetches the job through an internal endpoint).
   * attempts 1: a failed verification is reported by the worker and a person decides to run it again.
   * jobId = patch id + 5 minute bucket collapses a double click but never blocks a later retry.
   */
  async enqueueVerifyFix(job: VerifyFixJobData): Promise<void> {
    const workerToken = signWorkerToken({ orgId: job.orgId, scope: 'remediation', snapshotId: job.snapshotId });
    const bucket = Math.floor(Date.now() / 300_000);
    await this.verifyFixQueue.add(
      'verify-fix',
      { patchId: job.patchId, orgId: job.orgId, snapshotId: job.snapshotId, modeB: job.modeB, workerToken },
      {
        jobId: `verify-fix-${job.patchId}-${bucket}`,
        attempts: 1,
        removeOnComplete: JOB_OPTIONS.removeOnComplete,
        removeOnFail: JOB_OPTIONS.removeOnFail,
      },
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.verifyFixQueue.close();
    await this.githubIngestQueue.close();
    await this.detectQueue.close();
    await this.auditRunQueue.close();
    await this.ingestQueue.close();
    this.connection.disconnect();
  }
}
