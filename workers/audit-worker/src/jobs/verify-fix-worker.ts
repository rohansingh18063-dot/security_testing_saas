// Queue consumer for 'remediation-verify' (Phase 4, 4b; plan C4). A SEPARATE queue from 'sandbox-run': the sandbox
// runner treats every job on its queue as a run bound to a sandboxToken, a verify job is bound to a patch snapshot.
// Job data = VerifyFixJobData plus a short-lived worker token of scope 'remediation'. The token is never logged.
// Tests inside the verification reach customer code only through a Mode B test runner; none is injected here, so tests
// are reported 'unavailable' and the API maps that to 'fix_applied' (never 'verified').
import { Worker } from 'bullmq';
import type { ConnectionOptions } from 'bullmq';
import type { VerifyFixJobData } from '@audit/shared';
import { createApiClient } from '../api-client.js';
import { log, logError } from '../log.js';
import type { ModuleRunner } from '../runner.js';
import type { Workspace } from '../workspace.js';
import { runVerifyFix } from './verify-fix.js';

export const REMEDIATION_VERIFY_QUEUE = 'remediation-verify';

export type VerifyFixQueueData = VerifyFixJobData & { workerToken: string };

export function startVerifyFixWorker(o: {
  connection: ConnectionOptions;
  apiBaseUrl: string;
  createWorkspace: (objectKey: string) => Workspace;
  getRunner: (moduleId: string) => ModuleRunner;
  concurrency?: number;
}): Worker<VerifyFixQueueData> {
  const w = new Worker<VerifyFixQueueData>(
    REMEDIATION_VERIFY_QUEUE,
    async (job) => {
      const client = createApiClient({ baseUrl: o.apiBaseUrl, token: job.data.workerToken });
      await runVerifyFix(job.data, {
        api: { getJob: (id) => client.getJob(id), postVerification: (id, body) => client.postVerification(id, body) },
        createWorkspace: o.createWorkspace,
        getRunner: o.getRunner,
      });
    },
    { connection: o.connection, concurrency: o.concurrency ?? 1, lockDuration: 15 * 60_000 },
  );
  w.on('failed', (job, e) => logError('job failed', { queue: REMEDIATION_VERIFY_QUEUE, jobId: job?.id, error: e.name }));
  log('verify-fix worker started', { queue: REMEDIATION_VERIFY_QUEUE });
  return w;
}
