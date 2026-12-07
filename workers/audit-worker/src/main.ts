import { resolve } from 'node:path';
import { S3Client } from '@aws-sdk/client-s3';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  AUDIT_RUN_QUEUE,
  DELETION_QUEUE,
  DETECT_QUEUE,
  type AuditRunJobData,
  type DeleteJobData,
  type DetectJobData,
} from '@audit/shared';
import { createApiClient } from './api-client.js';
import { loadConfig } from './config.js';
import { loadGithubIngestConfig, startGithubIngestWorker } from './jobs/github-ingest.js';
import { runAudit } from './jobs/audit-run.js';
import { createDeletionApi, processDeleteSource } from './jobs/delete-source.js';
import { processDetect } from './jobs/detect.js';
import { startAiTriageWorker } from './jobs/ai-triage.js';
import { startVerifyFixWorker } from './jobs/verify-fix-worker.js';
import { logError, log } from './log.js';
import { getRunner } from './runners/index.js';
import { createWorkspace } from './workspace.js';

const cfg = loadConfig();
const tmpRoot = resolve(cfg.AUDIT_TMP_DIR);

const s3 = new S3Client({
  endpoint: cfg.S3_ENDPOINT,
  region: cfg.S3_REGION,
  forcePathStyle: true, // required for MinIO
  credentials: { accessKeyId: cfg.S3_ACCESS_KEY, secretAccessKey: cfg.S3_SECRET_KEY },
});
const connection = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null }); // required by BullMQ workers

const makeWorkspace = (objectKey: string) =>
  createWorkspace({ s3, bucket: cfg.S3_BUCKET_WORKSPACES, objectKey, tmpRoot });

// The API client is built per job: each job carries its own scoped worker token.
const clientFor = (token: string) => createApiClient({ baseUrl: cfg.API_INTERNAL_URL, token });

const detectWorker = new Worker<DetectJobData>(
  DETECT_QUEUE,
  (job) => processDetect(job.data, { api: clientFor(job.data.workerToken), createWorkspace: makeWorkspace }),
  { connection, concurrency: cfg.DETECT_CONCURRENCY },
);

const auditWorker = new Worker<AuditRunJobData>(
  AUDIT_RUN_QUEUE,
  (job) =>
    runAudit(job.data, {
      api: clientFor(job.data.workerToken),
      getRunner,
      createWorkspace: makeWorkspace,
      heartbeatIntervalMs: cfg.HEARTBEAT_INTERVAL_SECONDS * 1000,
    }),
  // Audits run long; a longer lock avoids spurious stalled-job pickups if the loop is briefly busy.
  { connection, concurrency: cfg.AUDIT_CONCURRENCY, lockDuration: 60_000 },
);

const deletionWorker = new Worker<DeleteJobData>(
  DELETION_QUEUE,
  (job) =>
    processDeleteSource(job.data, {
      s3,
      buckets: { uploads: cfg.S3_BUCKET_UPLOADS, workspaces: cfg.S3_BUCKET_WORKSPACES },
      api: createDeletionApi({ baseUrl: cfg.API_INTERNAL_URL, token: job.data.workerToken }),
    }),
  { connection, concurrency: 1 },
);

// Phase 2: GitHub ingest (clone container, tree check, ClamAV, history bundle). Off by default so a worker without
// the Docker network / ClamAV database does not start the queue. Concurrency comes from GITHUB_INGEST_CONCURRENCY
// (default 1); the worker logs its own failed jobs.
// These paths go straight into docker bind mounts, so they must be absolute (see CONTRACT-CHANGES, r2-e2e).
const absolutePaths = (c: ReturnType<typeof loadGithubIngestConfig>) => ({
  ...c,
  AUDIT_TMP_DIR: resolve(c.AUDIT_TMP_DIR),
  CLAMAV_DB_DIR: resolve(c.CLAMAV_DB_DIR),
});
const githubWorker = cfg.GITHUB_INGEST_ENABLED
  ? startGithubIngestWorker({ cfg: absolutePaths(loadGithubIngestConfig()), connection, s3 })
  : null;

// Phase 3: ai-triage consumer, only with FEATURE_AI_ENABLED=true (the API answers 409/503 when AI is off anyway).
const aiWorker = cfg.FEATURE_AI_ENABLED
  ? startAiTriageWorker({ connection, apiBaseUrl: cfg.API_INTERNAL_URL, concurrency: 1 })
  : null;

// Phase 4: remediation-verify consumer (separate from 'sandbox-run', which belongs to @audit/sandbox-runner).
const verifyFixWorker = startVerifyFixWorker({
  connection,
  apiBaseUrl: cfg.API_INTERNAL_URL,
  createWorkspace: makeWorkspace,
  getRunner,
});

for (const [name, w] of [['detect', detectWorker], ['audit-run', auditWorker], ['deletion', deletionWorker]] as const) {
  w.on('failed', (job, e) => logError('job failed', { queue: name, jobId: job?.id, error: e.name }));
}

log('audit worker started', {
  detectConcurrency: cfg.DETECT_CONCURRENCY,
  auditConcurrency: cfg.AUDIT_CONCURRENCY,
  githubIngest: githubWorker !== null,
  aiTriage: aiWorker !== null,
});

// Graceful shutdown: BullMQ close waits for in-flight jobs to finish.
let closing = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (closing) return;
    closing = true;
    void Promise.all([detectWorker.close(), auditWorker.close(), deletionWorker.close(), githubWorker?.close(), aiWorker?.close(), verifyFixWorker.close()])
      .then(() => connection.quit())
      .finally(() => {
        s3.destroy();
        process.exit(0);
      });
  });
}
