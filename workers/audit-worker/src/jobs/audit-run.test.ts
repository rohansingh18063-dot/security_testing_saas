import { describe, expect, it } from 'vitest';
import type { ModuleStatusUpdate, RunSpec } from '@audit/shared';
import type { ApiClient } from '../api-client.js';
import { ModuleError, type ModuleRunner, type ModuleRunResult } from '../runner.js';
import { getRunner } from '../runners/index.js';
import { runAudit, type AuditRunDeps } from './audit-run.js';

interface Call {
  moduleId: string;
  update: ModuleStatusUpdate;
}

function harness(opts: {
  modules: string[];
  runners?: Record<string, ModuleRunner['run']>;
  cancelOnHeartbeat?: boolean;
  moduleTimeoutSeconds?: number;
  useRealRegistry?: boolean;
}) {
  const statusCalls: Call[] = [];
  const finishCalls: unknown[] = [];
  const spec: RunSpec = {
    orgId: 'org-1',
    auditId: 'audit-1',
    snapshotObjectKey: 'tenants/org-1/snapshots/x.tar.gz',
    modules: opts.modules.map((moduleId) => ({ moduleId })),
    limits: { moduleTimeoutSeconds: opts.moduleTimeoutSeconds ?? 5, auditTimeoutSeconds: 60 },
  };
  const api: ApiClient = {
    getRunSpec: async () => spec,
    setModuleStatus: async (_a, moduleId, update) => {
      statusCalls.push({ moduleId, update });
      return { cancelRequested: false };
    },
    heartbeat: async () => ({ cancelRequested: opts.cancelOnHeartbeat ?? false }),
    finish: async (_a, body) => {
      finishCalls.push(body);
    },
    postDetectResult: async () => undefined,
    postFindings: async () => ({ inserted: 0 }),
    postDependencies: async () => ({ inserted: 0 }),
    postArtifact: async () => ({ registered: true as const }),
    postArchitecture: async () => undefined,
    postQuality: async () => undefined,
    postApiInventory: async () => undefined,
    postDbSchema: async () => undefined,
  };
  const deps: AuditRunDeps = {
    api,
    getRunner: opts.useRealRegistry
      ? getRunner
      : (moduleId) => ({ moduleId, run: opts.runners![moduleId]! }),
    createWorkspace: () => ({ get: async () => '/unused', cleanup: async () => undefined }),
    heartbeatIntervalMs: 5,
    sleep: async () => undefined,
  };
  const run = () => runAudit({ auditId: 'audit-1', orgId: 'org-1', workerToken: 'fake-token' }, deps);
  const statuses = (moduleId: string) => statusCalls.filter((c) => c.moduleId === moduleId).map((c) => c.update.status);
  return { run, statusCalls, finishCalls, statuses };
}

const completed = async (): Promise<ModuleRunResult> => ({ outcome: 'completed' });
const waitForAbort = (signal: AbortSignal) => new Promise<never>((_, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))));

describe('runAudit', () => {
  it('reports the not-implemented fallback as not_assessed, never completed', async () => {
    // '16' has no runner registered (Phase 3 modules 02/11/19/20/12 now have), so it must hit the fallback.
    const h = harness({ modules: ['16'], useRealRegistry: true });
    await h.run();
    expect(h.statuses('16')).toEqual(['running', 'not_assessed']);
    const last = h.statusCalls.at(-1)!.update;
    expect(last.reasonCode).toBe('module_not_implemented');
    expect(last.reason).toMatch(/^Not built yet/);
    expect(h.finishCalls).toEqual([{}]);
  });

  it('retries an infra error and then succeeds', async () => {
    let calls = 0;
    const h = harness({
      modules: ['06'],
      runners: {
        '06': async () => {
          calls += 1;
          if (calls === 1) throw new ModuleError('infra', 'container died');
          return { outcome: 'completed' };
        },
      },
    });
    await h.run();
    expect(h.statuses('06')).toEqual(['running', 'pending', 'running', 'completed']);
    expect(h.finishCalls).toEqual([{}]);
  });

  it('turns an infra error into error once attempts are exhausted', async () => {
    const h = harness({
      modules: ['06'],
      runners: { '06': async () => { throw new ModuleError('infra', 'still down'); } },
    });
    await h.run();
    expect(h.statuses('06')).toEqual(['running', 'pending', 'running', 'pending', 'running', 'error']);
    expect(h.statusCalls.at(-1)!.update).toMatchObject({ status: 'error', errorKind: 'infra' });
  });

  it('does not retry a tool error', async () => {
    const h = harness({
      modules: ['06'],
      runners: { '06': async () => { throw new ModuleError('tool', 'scanner crashed'); } },
    });
    await h.run();
    expect(h.statuses('06')).toEqual(['running', 'error']);
    expect(h.statusCalls.at(-1)!.update).toMatchObject({ errorKind: 'tool', errorMessage: 'scanner crashed' });
  });

  it('does not forward the text of unknown errors', async () => {
    const h = harness({
      modules: ['06'],
      runners: { '06': async () => { throw new Error('boom in /secret/file.env'); } },
    });
    await h.run();
    const last = h.statusCalls.at(-1)!.update;
    expect(last.errorKind).toBe('tool');
    expect(last.errorMessage).not.toContain('secret');
  });

  it('marks a module that exceeds its time limit as error kind timeout, without retry', async () => {
    const h = harness({
      modules: ['06', '05'],
      moduleTimeoutSeconds: 0.02,
      runners: { '06': (ctx) => waitForAbort(ctx.signal), '05': completed },
    });
    await h.run();
    expect(h.statuses('06')).toEqual(['running', 'error']);
    expect(h.statusCalls.find((c) => c.update.status === 'error')!.update.errorKind).toBe('timeout');
    expect(h.statuses('05')).toEqual(['running', 'completed']); // the audit carries on
  });

  it('aborts the running module on cancel and marks the rest cancelled', async () => {
    let sawAbort = false;
    const h = harness({
      modules: ['06', '05', '01'],
      cancelOnHeartbeat: true,
      runners: {
        '06': (ctx) => waitForAbort(ctx.signal).catch((e) => { sawAbort = ctx.signal.aborted; throw e; }),
        '05': completed,
        '01': completed,
      },
    });
    await h.run();
    expect(sawAbort).toBe(true);
    expect(h.statuses('06')).toEqual(['running', 'cancelled']);
    expect(h.statuses('05')).toEqual(['cancelled']);
    expect(h.statuses('01')).toEqual(['cancelled']);
    expect(h.finishCalls).toEqual([{}]);
  });

  it('always calls finish, flagging orchestrationFailed when the orchestration crashes', async () => {
    const failures: unknown[] = [];
    const deps: AuditRunDeps = {
      api: {
        getRunSpec: async () => { throw new Error('api down'); },
        setModuleStatus: async () => ({ cancelRequested: false }),
        heartbeat: async () => ({ cancelRequested: false }),
        finish: async (_a, body) => { failures.push(body); },
        postDetectResult: async () => undefined,
        postFindings: async () => ({ inserted: 0 }),
        postDependencies: async () => ({ inserted: 0 }),
        postArtifact: async () => ({ registered: true as const }),
        postArchitecture: async () => undefined,
        postQuality: async () => undefined,
        postApiInventory: async () => undefined,
        postDbSchema: async () => undefined,
      },
      getRunner: (moduleId) => ({ moduleId, run: completed }),
      createWorkspace: () => ({ get: async () => '/unused', cleanup: async () => undefined }),
      heartbeatIntervalMs: 5,
    };
    await runAudit({ auditId: 'audit-1', orgId: 'org-1', workerToken: 'fake-token' }, deps);
    expect(failures).toEqual([{ orchestrationFailed: true, errorMessage: 'Audit orchestration failed' }]);
  });
});
