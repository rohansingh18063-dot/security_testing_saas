import { describe, expect, it, vi } from 'vitest';
import type { LiveAuthorizeResponse, LiveResultIngest } from '@audit/shared';
import { ModuleError, type ModuleRunContext } from '../../runner.js';
import { ContainerError } from '../../sandbox/container.js';
import type { LiveApi } from './live-api.js';
import { runLiveTool, type LiveSessionDeps, type ToolOutput, type ToolSpec } from './live-session.js';
import { toModuleResult } from './live-runners.js';

// Written (not run). These are the live-runner gate tests: nothing may run unless every gate says yes.

const AUDIT = '11111111-1111-4111-8111-111111111111';
const LEASE = '22222222-2222-4222-8222-222222222222';
const TARGET = '33333333-3333-4333-8333-333333333333';

const allow: LiveAuthorizeResponse = {
  decision: 'allow',
  leaseId: LEASE,
  pinnedIp: '93.184.216.34',
  scheme: 'https',
  host: 'shop.example.com',
  port: 443,
  caps: { maxRps: 2, maxConcurrentUsers: 1, maxDurationSeconds: 60, maxTotalRequests: 100 },
  leaseExpiresAt: '2026-12-01T12:00:00.000Z',
  heartbeatSeconds: 5,
};

function fakeApi(over: Partial<LiveApi> = {}) {
  const posted: LiveResultIngest[] = [];
  const api: LiveApi = {
    getPlan: vi.fn(async () => ({ targetId: TARGET })),
    authorize: vi.fn(async () => allow),
    heartbeat: vi.fn(async () => ({ stop: false })),
    finish: vi.fn(async () => undefined),
    postResult: vi.fn(async (b: LiveResultIngest) => void posted.push(b)),
    ...over,
  };
  return { api, posted };
}

function fakeCtx(findingsPosted: unknown[] = []): ModuleRunContext {
  return {
    auditId: AUDIT,
    orgId: '44444444-4444-4444-8444-444444444444',
    workspaceDir: async () => '/never-used',
    signal: new AbortController().signal,
    report: () => undefined,
    api: { postFindings: async (_id: string, b: unknown) => (findingsPosted.push(b), { inserted: 1 }) } as unknown as ModuleRunContext['api'],
  };
}

const output = (over: Partial<ToolOutput> = {}): ToolOutput => ({
  status: 'completed',
  environment: { runner: 'test runner', toolVersion: '1.0' },
  startedAt: '2026-12-01T10:00:00.000Z',
  measuredAt: '2026-12-01T10:00:30.000Z',
  measurements: [{ basis: 'measured', metric: 'lcp_ms', value: 1200, unit: 'ms' }],
  estimates: [],
  pages: [],
  findings: [],
  scanner: 'lighthouse',
  scannerVersion: '1.0',
  requestsMade: 20,
  dataPoints: 1,
  ...over,
});

const spec = (execute: ToolSpec['execute'], over: Partial<ToolSpec> = {}): ToolSpec => ({ tool: 'lighthouse', image: 'img:local', execute, ...over });

function deps(api: LiveApi, over: Partial<LiveSessionDeps> = {}): LiveSessionDeps {
  return {
    api,
    env: { FEATURE_LIVE_SCAN_ENABLED: 'true' },
    imageExists: async () => true,
    tmpRoot: process.env.TMPDIR ?? process.env.TEMP ?? '/tmp',
    heartbeatMs: 5,
    ...over,
  };
}

describe('runLiveTool gates (nothing runs unless every gate says yes)', () => {
  it.each([undefined, 'false', 'TRUE', '1', 'yes', ''])('flag %j: no API call, no container', async (v) => {
    const { api } = fakeApi();
    const execute = vi.fn();
    const r = await runLiveTool(spec(execute), fakeCtx(), deps(api, { env: { FEATURE_LIVE_SCAN_ENABLED: v } }));
    expect(r.outcome).toBe('not_assessed');
    expect(r.reasonCode).toBe('feature_disabled');
    expect(api.getPlan).not.toHaveBeenCalled();
    expect(api.authorize).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('no target chosen: not_assessed, the guard is never asked', async () => {
    const { api } = fakeApi({ getPlan: vi.fn(async () => ({ targetId: null })) });
    const execute = vi.fn();
    const r = await runLiveTool(spec(execute), fakeCtx(), deps(api));
    expect(r).toMatchObject({ outcome: 'not_assessed', reasonCode: 'no_live_target', notStarted: true });
    expect(api.authorize).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('missing image or missing egress network: not_assessed before a lease is requested', async () => {
    const a = fakeApi();
    const e1 = vi.fn();
    const r1 = await runLiveTool(spec(e1), fakeCtx(), deps(a.api, { imageExists: async () => false }));
    expect(r1.reasonCode).toBe('live_image_missing');
    const r2 = await runLiveTool(spec(e1, { unavailable: { reasonCode: 'live_network_missing', reason: 'x' } }), fakeCtx(), deps(a.api));
    expect(r2.reasonCode).toBe('live_network_missing');
    expect(a.api.authorize).not.toHaveBeenCalled();
    expect(e1).not.toHaveBeenCalled();
  });

  it.each(['target_not_verified', 'org_kill_switch', 'global_kill_switch', 'cooldown_active', 'org_not_opted_in', 'g5_not_acknowledged'] as const)(
    'guard refusal %s: nothing runs, nothing posted, never "passed"',
    async (reason) => {
      const { api, posted } = fakeApi({ authorize: vi.fn(async () => ({ decision: 'refuse' as const, reason })) });
      const execute = vi.fn();
      const r = await runLiveTool(spec(execute), fakeCtx(), deps(api));
      expect(r.outcome).toBe('not_assessed');
      expect(r.reasonCode).toBe(`live_refused_${reason}`);
      expect(execute).not.toHaveBeenCalled();
      expect(posted).toHaveLength(0);
      expect(api.finish).not.toHaveBeenCalled(); // no lease was ever issued
    },
  );
});

describe('runLiveTool with an allowed lease', () => {
  it('runs, closes the lease, posts a dated result and findings, and derives passed only with data', async () => {
    const { api, posted } = fakeApi();
    const findings: unknown[] = [];
    const r = await runLiveTool(spec(async () => output()), fakeCtx(findings), deps(api));
    expect(r.outcome).toBe('passed');
    expect(api.finish).toHaveBeenCalledWith({ leaseId: LEASE, requestsMade: 20, outcome: 'completed' });
    expect(posted[0]).toMatchObject({ status: 'completed', tool: 'lighthouse', leaseId: LEASE, targetId: TARGET });
    expect(posted[0]!.measuredAt).toBe('2026-12-01T10:00:30.000Z');
    expect(posted[0]!.environment.runner).toBe('test runner');
  });

  it('a clean run with zero data points is not_assessed, not passed', async () => {
    const { api } = fakeApi();
    const r = await runLiveTool(spec(async () => output({ measurements: [], dataPoints: 0 })), fakeCtx(), deps(api));
    expect(r.outcome).toBe('not_assessed');
    expect(r.reasonCode).toBe('no_data_collected');
  });

  it('findings make the check failed and are posted under the right module', async () => {
    const { api } = fakeApi();
    const sent: Array<{ moduleId: string }> = [];
    const finding = { scanner: 'lighthouse', scannerVersion: '1', ruleId: 'lighthouse.x', moduleId: '07', title: 't', severity: 'low' as const, confidence: 'likely' as const };
    const r = await runLiveTool(spec(async () => output({ findings: [finding] })), fakeCtx(sent), deps(api));
    expect(r.outcome).toBe('failed');
    expect(sent[0]!.moduleId).toBe('07');
  });

  it('kill switch: heartbeat stop aborts the run, partial data is dropped, no findings, never passed, lease closed', async () => {
    const { api, posted } = fakeApi({ heartbeat: vi.fn(async () => ({ stop: true, reason: 'kill_switch_org' as const })) });
    const sent: unknown[] = [];
    const r = await runLiveTool(
      spec(
        ({ signal }) =>
          new Promise<ToolOutput>((_res, rej) => {
            signal.addEventListener('abort', () => rej(new ContainerError('aborted', 'aborted')));
          }),
      ),
      fakeCtx(sent),
      deps(api),
    );
    expect(r.outcome).toBe('not_assessed');
    expect(r.reasonCode).toBe('live_run_stopped');
    expect(posted[0]).toMatchObject({ status: 'killed', reasonCode: 'kill_switch_org', measurements: [], pages: [] });
    expect(sent).toHaveLength(0);
    expect(api.finish).toHaveBeenCalledWith(expect.objectContaining({ leaseId: LEASE, outcome: 'worker_error' }));
  });

  it('silent heartbeat (3 failures) also stops the run: silence means stop', async () => {
    const { api, posted } = fakeApi({ heartbeat: vi.fn(async () => Promise.reject(new Error('down'))) });
    await runLiveTool(
      spec(({ signal }) => new Promise<ToolOutput>((_r, rej) => signal.addEventListener('abort', () => rej(new ContainerError('aborted', 'a'))))),
      fakeCtx(),
      deps(api),
    );
    expect(posted[0]).toMatchObject({ status: 'killed', reasonCode: 'heartbeat_lost' });
  });

  it('a crashing tool still closes the lease and reports error', async () => {
    const { api, posted } = fakeApi();
    const r = await runLiveTool(spec(async () => Promise.reject(new Error('boom'))), fakeCtx(), deps(api));
    expect(r.outcome).toBe('error');
    expect(posted[0]!.status).toBe('failed');
    expect(api.finish).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'worker_error' }));
  });

  it('a cancelled audit throws instead of reporting', async () => {
    const { api } = fakeApi();
    const ac = new AbortController();
    const ctx = { ...fakeCtx(), signal: ac.signal };
    await expect(
      runLiveTool(spec(async () => (ac.abort(), output())), ctx, deps(api)),
    ).rejects.toBeInstanceOf(ModuleError);
    expect(api.finish).toHaveBeenCalled(); // lease closed even on cancel
  });
});

describe('toModuleResult', () => {
  const r = (outcome: 'passed' | 'failed' | 'not_assessed' | 'error') => ({
    tool: 'lighthouse' as const,
    checkId: 'runtime_lighthouse',
    outcome,
    reasonCode: outcome === 'not_assessed' ? 'feature_disabled' : undefined,
    findingsPosted: 0,
    notStarted: outcome === 'not_assessed',
  });

  it('is never "completed" unless at least one check was really assessed', () => {
    expect(toModuleResult([r('not_assessed'), r('not_assessed')]).outcome).toBe('not_assessed');
    expect(toModuleResult([r('passed'), r('not_assessed')]).outcome).toBe('completed');
    expect(toModuleResult([r('failed')]).outcome).toBe('completed');
    expect(() => toModuleResult([r('error')])).toThrow(ModuleError);
  });

  it('carries per-check outcomes so the unassessed one stays not_assessed', () => {
    const res = toModuleResult([r('passed'), { ...r('not_assessed'), checkId: 'runtime_zap_baseline' }]);
    expect(res.summary).toMatchObject({ checks: { runtime_lighthouse: { outcome: 'passed' }, runtime_zap_baseline: { outcome: 'not_assessed' } } });
  });
});
