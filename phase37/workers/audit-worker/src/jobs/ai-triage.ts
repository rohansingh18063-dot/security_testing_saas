// 'ai-triage' queue job (Phase 3, 3c). The worker NEVER talks to a model and never sees finding text: it only paces
// the work and calls the internal API (/v1/internal/ai/*, worker token scope 'ai' bound to one audit). The API owns
// the gateway call (policy tier, redaction, budgets, cache), validation and storage.
//
// Flow: state=running -> plan -> triage in batches of <=10 -> correlate -> narrative -> state=completed.
// Stops cleanly (completed, with a reason code) when the API reports a budget or policy stop; stops silently when
// the API answers 409 ai_disabled (FEATURE_AI_ENABLED off). Every API step is idempotent, so a BullMQ retry of the
// whole job repeats no model call whose result is already stored.
//
// Registration (integrator, main.ts): see startAiTriageWorker at the bottom. Gated by FEATURE_AI_ENABLED so a worker
// without AI configured does not even open the queue.
import { Worker } from 'bullmq';
import type { ConnectionOptions } from 'bullmq';
import {
  AI_TRIAGE_QUEUE,
  type AiBatchResultResponse,
  type AiRunStateRequest,
  type AiStopReason,
  type AiTriageJobData,
  type AiTriagePlanResponse,
} from '@audit/shared';
import { log } from '../log.js';

const BATCH = 10;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A 4xx answer. Final: retrying will not help. `code` is the API's stable code (e.g. 'ai_disabled'), if any. */
export class AiApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(`AI API answered ${status}`);
    this.name = 'AiApiError';
  }
}

export interface AiTriageApi {
  state(auditId: string, body: AiRunStateRequest): Promise<void>;
  plan(auditId: string): Promise<AiTriagePlanResponse>;
  triage(auditId: string, findingIds: string[]): Promise<AiBatchResultResponse>;
  correlate(auditId: string): Promise<AiBatchResultResponse>;
  narrative(auditId: string): Promise<AiBatchResultResponse>;
}

/** Minimal client (api-client.ts is a shared hub file). The token is sent as x-worker-token and never logged. */
export function createAiApi(o: { baseUrl: string; token: string; fetchImpl?: typeof fetch }): AiTriageApi {
  const f = o.fetchImpl ?? fetch;
  const call = async <T>(path: string, body: unknown, timeoutMs: number): Promise<T> => {
    const res = await f(`${o.baseUrl}/v1/internal/ai/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-worker-token': o.token },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    if (res.ok) return (text ? JSON.parse(text) : null) as T;
    let code: string | null = null;
    try {
      const j = JSON.parse(text) as { code?: unknown; message?: { code?: unknown } };
      code = typeof j.code === 'string' ? j.code : typeof j.message?.code === 'string' ? j.message.code : null;
    } catch {
      /* not JSON */
    }
    // 4xx is final (bad token, disabled). 5xx throws a plain Error so BullMQ retries the job.
    if (res.status >= 400 && res.status < 500) throw new AiApiError(res.status, code);
    throw new Error(`AI API answered ${res.status}`);
  };
  return {
    state: (id, body) => call(`audits/${id}/state`, body, 15_000),
    plan: (id) => call(`audits/${id}/plan`, {}, 30_000),
    // Up to 10 sequential model calls inside one request.
    triage: (id, findingIds) => call(`audits/${id}/triage`, { findingIds }, 240_000),
    correlate: (id) => call(`audits/${id}/correlate`, {}, 180_000),
    narrative: (id) => call(`audits/${id}/narrative`, {}, 180_000),
  };
}

export interface AiTriageResult {
  outcome: 'completed' | 'stopped' | 'disabled';
  stopReason: AiStopReason | null;
  counts: { triaged: number; correlated: number; skippedBudget: number; invalidOutput: number };
}

export interface AiTriageDeps {
  api: AiTriageApi;
  /** Injectable for tests: how long to wait before re-planning when the audit's findings are not visible yet. */
  replanDelayMs?: number;
}

export async function processAiTriage(data: AiTriageJobData, deps: AiTriageDeps): Promise<AiTriageResult> {
  const { api } = deps;
  const { auditId } = data;
  const counts = { triaged: 0, correlated: 0, skippedBudget: 0, invalidOutput: 0 };
  const done = (outcome: AiTriageResult['outcome'], stopReason: AiStopReason | null = null): AiTriageResult => ({
    outcome,
    stopReason,
    counts,
  });

  try {
    await api.state(auditId, { state: 'running' });
    let plan = await api.plan(auditId);
    // The finish transaction that enqueued this job may not be visible yet: look once more before concluding.
    if (plan.totalOpen === 0) {
      await sleep(deps.replanDelayMs ?? 10_000);
      plan = await api.plan(auditId);
    }

    for (let i = 0; i < plan.findingIds.length; i += BATCH) {
      const ids = plan.findingIds.slice(i, i + BATCH);
      const r = await api.triage(auditId, ids);
      counts.triaged += r.created;
      counts.invalidOutput += r.invalidOutput;
      if (r.stop) {
        counts.skippedBudget = r.stop === 'budget_exhausted' ? plan.findingIds.length - i : 0;
        return await finishStopped(api, auditId, r.stop, counts, done);
      }
    }

    const corr = await api.correlate(auditId);
    counts.correlated += corr.created;
    counts.invalidOutput += corr.invalidOutput;
    if (corr.stop) return await finishStopped(api, auditId, corr.stop, counts, done);

    const narr = await api.narrative(auditId);
    counts.invalidOutput += narr.invalidOutput;
    if (narr.stop) return await finishStopped(api, auditId, narr.stop, counts, done);

    await api.state(auditId, { state: 'completed', counts });
    log('ai triage completed', { auditId, ...counts });
    return done('completed');
  } catch (e) {
    if (e instanceof AiApiError && e.code === 'ai_disabled') {
      log('ai triage skipped: feature disabled', { auditId });
      return done('disabled', 'feature_disabled');
    }
    // Best effort: tell the UI the AI step failed, then rethrow so BullMQ applies its retry policy. The audit and its
    // deterministic results are unaffected either way.
    if (!(e instanceof AiApiError)) {
      await api.state(auditId, { state: 'failed', reasonCode: 'worker_error' }).catch(() => undefined);
    }
    throw e;
  }
}

async function finishStopped(
  api: AiTriageApi,
  auditId: string,
  reason: AiStopReason,
  counts: AiTriageResult['counts'],
  done: (o: AiTriageResult['outcome'], r?: AiStopReason | null) => AiTriageResult,
): Promise<AiTriageResult> {
  if (reason === 'feature_disabled') return done('disabled', reason);
  await api.state(auditId, { state: 'completed', reasonCode: reason, counts });
  log('ai triage stopped', { auditId, reason, triaged: counts.triaged });
  return done('stopped', reason);
}

/**
 * Registration helper for main.ts (integrator). Call only when FEATURE_AI_ENABLED === 'true':
 *   const aiWorker = process.env.FEATURE_AI_ENABLED === 'true'
 *     ? startAiTriageWorker({ connection, apiBaseUrl: cfg.API_INTERNAL_URL, concurrency: 1 }) : null;
 * and add aiWorker?.close() to the shutdown list. Concurrency 1 by default: model calls are the cost driver and the
 * gateway budgets are per audit and per org, so parallel audits gain little.
 */
export function startAiTriageWorker(o: { connection: ConnectionOptions; apiBaseUrl: string; concurrency?: number }): Worker<AiTriageJobData> {
  const w = new Worker<AiTriageJobData>(
    AI_TRIAGE_QUEUE,
    (job) => processAiTriage(job.data, { api: createAiApi({ baseUrl: o.apiBaseUrl, token: job.data.workerToken }) }),
    // Long lock: a batch of model calls can take minutes.
    { connection: o.connection, concurrency: o.concurrency ?? 1, lockDuration: 300_000 },
  );
  w.on('failed', (job, e) => log('job failed', { queue: AI_TRIAGE_QUEUE, jobId: job?.id, error: e.name }));
  return w;
}
