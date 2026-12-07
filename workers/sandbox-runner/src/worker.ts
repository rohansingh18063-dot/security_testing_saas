import { Worker } from 'bullmq';
import { Redis as IORedis } from 'ioredis';
import { SANDBOX_RUN_QUEUE } from '@audit/shared';
import type { SandboxRunJobData } from '@audit/shared';
import { SandboxApiClient } from './api-client.js';
import type { RunnerConfig } from './config.js';
import { executeRun } from './run-plan.js';
import { createRuntime } from './runtimes/index.js';
import { createSnapshotFetcher } from './snapshot-source.js';

/**
 * BullMQ consumer for 'sandbox-run'. Job data = ids + a run-bound token only.
 * Order of safety checks: (1) loadConfig refused to start without the flags and the G4 reference; (2) claim()
 * re-checks the full gate in the API and refuses when it is closed; (3) docker-args lints the argv; (4) the
 * container itself is hardened. Logs carry run ids and status codes only, never output or paths.
 * NOT APPROVED to run customer code until gate G4 passes.
 */
export function startWorker(cfg: RunnerConfig, log: (msg: string) => void = (m) => console.log(m)): Worker<SandboxRunJobData> {
  const connection = new IORedis(cfg.REDIS_URL, { maxRetriesPerRequest: null });
  const api = new SandboxApiClient(cfg.API_INTERNAL_URL);
  const runtime = createRuntime(cfg);
  const fetchSnapshot = createSnapshotFetcher(cfg);

  return new Worker<SandboxRunJobData>(
    SANDBOX_RUN_QUEUE,
    async (job) => {
      const { runId, sandboxToken } = job.data;
      const claim = await api.claim(runId, sandboxToken);
      if (claim.kind === 'refused') {
        log(`sandbox run ${runId}: not started (api answered ${claim.status})`);
        return { started: false };
      }
      const result = await executeRun({ cfg, runtime, fetchSnapshot }, claim.run);
      if (result.status === 'error' && result.phases.length === 0) {
        // Infrastructure failure: record as error (never as a customer-code outcome).
        await api.reportError(runId, sandboxToken, result.notes[0] ?? 'worker_error');
      } else {
        await api.submitResult(runId, sandboxToken, result);
      }
      log(`sandbox run ${runId}: finished with ${result.status}`);
      return { started: true, status: result.status };
    },
    { connection, concurrency: cfg.SANDBOX_CONCURRENCY },
  );
}
