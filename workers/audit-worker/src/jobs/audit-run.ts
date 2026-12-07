import { RETRY, shouldRetry } from '@audit/shared';
import type { AuditRunJobData, ErrorKind, ModuleStatusUpdate } from '@audit/shared';
import { ApiError, type ApiClient, type WorkerRunSpec } from '../api-client.js';
import { log, logError } from '../log.js';
import { ModuleError, sanitizeMessage, type ModuleRunResult, type ModuleRunner } from '../runner.js';
import type { Workspace } from '../workspace.js';

export interface AuditRunDeps {
  api: ApiClient;
  getRunner: (moduleId: string) => ModuleRunner;
  /** Lazy workspace for the snapshot; extracted only if a runner calls workspaceDir(). */
  createWorkspace: (objectKey: string) => Workspace;
  heartbeatIntervalMs: number;
  /** Injected so tests do not wait for real backoff. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

type AttemptOutcome =
  | { kind: 'result'; result: ModuleRunResult; reported?: Record<string, unknown> }
  | { kind: 'error'; errorKind: ErrorKind; message: string }
  | { kind: 'cancelled' };

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Maps whatever a runner threw to an error kind and a message that is safe to store. */
function classify(e: unknown): { errorKind: ErrorKind; message: string } {
  if (e instanceof ModuleError) return { errorKind: e.kind, message: sanitizeMessage(e.message) };
  // Unknown errors may carry file names or paths; do not forward their text.
  return { errorKind: 'tool', message: 'Module failed unexpectedly' };
}

/**
 * Orchestrates one audit. Sprint 3 runs modules strictly one at a time.
 * TODO(parallelism): run independent modules concurrently (bounded pool); the workspace is
 * read-only shared state so it is safe, but status/heartbeat bookkeeping must become per-module.
 * finish() is always called, with orchestrationFailed only if the orchestration itself crashed.
 */
export async function runAudit(data: AuditRunJobData, deps: AuditRunDeps): Promise<void> {
  const { api } = deps;
  const now = deps.now ?? Date.now;
  const auditId = data.auditId;
  const startedAt = now();
  let ws: Workspace | null = null;
  let orchestrationFailed = false;
  let errorMessage: string | undefined;

  try {
    const spec = await api.getRunSpec(auditId);
    ws = deps.createWorkspace(spec.snapshotObjectKey);
    const workspace = ws;
    const deadline = startedAt + spec.limits.auditTimeoutSeconds * 1000;

    for (let i = 0; i < spec.modules.length; i++) {
      const moduleId = spec.modules[i]!.moduleId;
      const rest = spec.modules.slice(i).map((m) => m.moduleId);

      if (now() >= deadline) {
        await markAll(api, auditId, rest, {
          status: 'skipped',
          reasonCode: 'audit_timeout',
          reason: 'Audit time limit reached before this module could run',
        });
        break;
      }

      const outcome = await runModule({ spec, moduleId, deps, workspace, deadline, now });
      if (outcome === 'cancelled') {
        // The current module was already reported cancelled; everything after it never started.
        await markAll(api, auditId, rest.slice(1), {
          status: 'cancelled',
          reasonCode: 'cancelled',
          reason: 'Audit was cancelled before this module started',
        });
        break;
      }
    }
  } catch (e) {
    orchestrationFailed = true;
    errorMessage = e instanceof ApiError ? sanitizeMessage(e.message) : 'Audit orchestration failed';
    logError('audit orchestration failed', { auditId, error: e instanceof Error ? e.name : 'unknown' });
  } finally {
    // Cleanup must not prevent finish.
    await ws?.cleanup().catch(() => logError('workspace cleanup failed', { auditId }));
    await api.finish(auditId, orchestrationFailed ? { orchestrationFailed: true, errorMessage } : {});
    log('audit run finished', { auditId, orchestrationFailed, ms: now() - startedAt });
  }
}

/** Marks modules via the status endpoint; one failure must not hide the others. */
async function markAll(api: ApiClient, auditId: string, moduleIds: string[], update: ModuleStatusUpdate): Promise<void> {
  for (const id of moduleIds) {
    try {
      await api.setModuleStatus(auditId, id, update);
    } catch (e) {
      logError('could not mark module', { auditId, moduleId: id, status: update.status, error: e instanceof Error ? e.name : 'unknown' });
    }
  }
}

async function runModule(a: {
  spec: WorkerRunSpec;
  moduleId: string;
  deps: AuditRunDeps;
  workspace: Workspace;
  deadline: number;
  now: () => number;
}): Promise<'done' | 'cancelled'> {
  const { spec, moduleId, deps } = a;
  const { api } = deps;
  const auditId = spec.auditId;
  const sleep = deps.sleep ?? defaultSleep;

  for (let attempt = 1; ; attempt++) {
    let started;
    try {
      started = await api.setModuleStatus(auditId, moduleId, { status: 'running' });
    } catch (e) {
      // 409: the module is already terminal (e.g. a job redelivered after a crash). Nothing to do.
      if (e instanceof ApiError && e.status === 409) {
        log('module already settled, skipping', { auditId, moduleId });
        return 'done';
      }
      throw e;
    }
    if (started.cancelRequested) {
      await api.setModuleStatus(auditId, moduleId, {
        status: 'cancelled',
        reasonCode: 'cancelled',
        reason: 'Cancelled by user',
      });
      return 'cancelled';
    }

    const timeoutMs = Math.max(1, Math.min(spec.limits.moduleTimeoutSeconds * 1000, a.deadline - a.now()));
    const out = await executeOnce({ ...a, timeoutMs, attempt });

    if (out.kind === 'cancelled') {
      await api.setModuleStatus(auditId, moduleId, {
        status: 'cancelled',
        reasonCode: 'cancelled',
        reason: 'Cancelled by user',
      });
      return 'cancelled';
    }

    if (out.kind === 'result') {
      const r = out.result;
      const summary = r.summary ?? out.reported;
      if (r.outcome === 'completed' || r.outcome === 'not_applicable' || r.outcome === 'not_assessed') {
        await api.setModuleStatus(auditId, moduleId, {
          status: r.outcome,
          ...(r.reasonCode ? { reasonCode: r.reasonCode } : {}),
          ...(r.reason ? { reason: sanitizeMessage(r.reason) } : {}),
          ...(summary ? { resultSummary: summary } : {}),
        });
        return 'done';
      }
      // A runner returned something outside the contract: an error, never an implicit pass.
      await api.setModuleStatus(auditId, moduleId, {
        status: 'error',
        errorKind: 'tool',
        errorMessage: 'Module returned an invalid outcome',
      });
      return 'done';
    }

    // Error path. Only 'infra' is retried (shouldRetry), bounded by RETRY.maxAttempts.
    if (shouldRetry(out.errorKind, attempt) && attempt < RETRY.maxAttempts) {
      // running -> pending is the retry-only transition; the API emits module.retrying.
      await api.setModuleStatus(auditId, moduleId, {
        status: 'pending',
        errorKind: out.errorKind,
        errorMessage: out.message,
      });
      await sleep(RETRY.backoffMs[attempt - 1] ?? RETRY.backoffMs[RETRY.backoffMs.length - 1]!);
      continue;
    }
    await api.setModuleStatus(auditId, moduleId, {
      status: 'error',
      errorKind: out.errorKind,
      errorMessage: out.message,
    });
    return 'done';
  }
}

/** One attempt: runner under timeout + heartbeat + cancel. Never throws. */
async function executeOnce(a: {
  spec: WorkerRunSpec;
  moduleId: string;
  deps: AuditRunDeps;
  workspace: Workspace;
  timeoutMs: number;
  attempt: number;
}): Promise<AttemptOutcome> {
  const { spec, moduleId, deps } = a;
  const auditId = spec.auditId;
  const controller = new AbortController();
  let cancelled = false;
  let timedOut = false;
  let reported: Record<string, unknown> | undefined;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, a.timeoutMs);

  // Heartbeat keeps the API from treating the module as stale and carries cancel requests back to us.
  let beating = false;
  const heartbeat = setInterval(() => {
    if (beating) return;
    beating = true;
    deps.api
      .heartbeat(auditId, { moduleId })
      .then((r) => {
        if (r.cancelRequested) {
          cancelled = true;
          controller.abort();
        }
      })
      .catch((e: unknown) => logError('heartbeat failed', { auditId, moduleId, error: e instanceof Error ? e.name : 'unknown' }))
      .finally(() => {
        beating = false;
      });
  }, deps.heartbeatIntervalMs);

  const aborted = new Promise<null>((resolve) => {
    controller.signal.addEventListener('abort', () => resolve(null), { once: true });
  });

  try {
    const runner = deps.getRunner(moduleId);
    const run = Promise.resolve()
      .then(() =>
        runner.run({
          auditId,
          orgId: spec.orgId,
          workspaceDir: () => a.workspace.get(),
          signal: controller.signal,
          api: deps.api,
          historyObjectKey: a.spec.historyObjectKey ?? null,
          historyTruncated: a.spec.historyTruncated ?? null,
          report: (s) => {
            reported = s;
          },
        }),
      )
      .then((result) => ({ result }));
    run.catch(() => undefined); // if abort wins the race, a later rejection must not be unhandled

    // Racing the abort means a runner that ignores its signal cannot hang the audit.
    const winner = await Promise.race([run, aborted]);
    if (cancelled) return { kind: 'cancelled' };
    if (winner === null || timedOut) {
      return { kind: 'error', errorKind: 'timeout', message: 'Module exceeded its time limit' };
    }
    return { kind: 'result', result: winner.result, reported };
  } catch (e) {
    if (cancelled) return { kind: 'cancelled' };
    if (timedOut) return { kind: 'error', errorKind: 'timeout', message: 'Module exceeded its time limit' };
    const c = classify(e);
    logError('module attempt failed', { auditId, moduleId, attempt: a.attempt, errorKind: c.errorKind });
    return { kind: 'error', ...c };
  } finally {
    clearTimeout(timer);
    clearInterval(heartbeat);
  }
}
