// Written, NOT run. executeRun with a fake runtime: no process or container is ever started.
import { describe, expect, it, vi } from 'vitest';
import { executeRun } from './run-plan.js';
import type { ClaimedRun, RunDeps } from './run-plan.js';
import type { RuntimeOutcome, SandboxRuntime } from './runtime.js';

const run: ClaimedRun = { runId: '22222222-2222-4222-8222-222222222222', stack: 'node-npm', phases: ['install', 'test'], snapshotObjectKey: 'tenants/x/snapshots/y.tar.gz', allowRegistryProxy: false, registryProxyUrl: null };
const b64 = (s: string) => Buffer.from(s).toString('base64');
const phase = (o: Partial<Record<string, unknown>> = {}) => ({ phase: 'test', exitCode: 0, signal: null, timedOut: false, skipped: false, durationMs: 10, outputB64: b64('ok'), outputTruncated: false, ...o });
const sup = (o: Record<string, unknown> = {}) => Buffer.from(JSON.stringify({ v: 1, phases: [phase()], files: {}, violations: [], ...o }));

function deps(outcome: Partial<RuntimeOutcome> | Error, fetch: () => Promise<Buffer> = async () => Buffer.from('tar')) {
  const cleanup = vi.fn(async () => undefined);
  const runtime: SandboxRuntime = {
    name: 'gvisor',
    run: async () => { if (outcome instanceof Error) throw outcome; return { exitCode: 0, timedOut: false, stdoutOverflow: false, stdout: Buffer.alloc(0), stderrTail: '', ...outcome }; },
    cleanup,
    imageDigest: async () => 'sha256:' + 'a'.repeat(64),
  };
  const d: RunDeps = { cfg: { SANDBOX_IMAGE: 'img', SANDBOX_SECCOMP_PROFILE: 'p.json', SANDBOX_APPARMOR_PROFILE: undefined, SANDBOX_REGISTRY_NETWORK: undefined, SANDBOX_RUNTIME: 'gvisor' }, runtime, fetchSnapshot: fetch };
  return { d, cleanup };
}

describe('executeRun', () => {
  it('a clean run with a parsed report completes', async () => {
    const xml = '<testsuite><testcase classname="a" name="b"/></testsuite>';
    const { d } = deps({ stdout: sup({ files: { 'junit.xml': b64(xml) } }) });
    const r = await executeRun(d, run);
    expect(r.status).toBe('completed');
    expect(r.tests?.total).toBe(1);
  });
  it('no supervisor output is an ERROR, never a pass', async () => {
    const { d } = deps({ stdout: Buffer.from('not json') });
    const r = await executeRun(d, run);
    expect(r.status).toBe('error');
    expect(r.notes).toContain('no_supervisor_result');
  });
  it('host timeout is timed_out', async () => {
    expect((await executeRun(deps({ timedOut: true }).d, run)).status).toBe('timed_out');
  });
  it('stdout flood is a policy violation', async () => {
    expect((await executeRun(deps({ stdoutOverflow: true }).d, run)).status).toBe('policy_violation');
  });
  it('a failing test phase is failed_phase; a signal-killed phase is policy_violation', async () => {
    expect((await executeRun(deps({ stdout: sup({ phases: [phase({ exitCode: 1 })] }) }).d, run)).status).toBe('failed_phase');
    expect((await executeRun(deps({ stdout: sup({ phases: [phase({ exitCode: null, signal: 'SIGKILL' })] }) }).d, run)).status).toBe('policy_violation');
  });
  it('redacts secrets from output tails', async () => {
    const { d } = deps({ stdout: sup({ phases: [phase({ outputB64: b64('API_KEY=supersecretvalue123') })] }) });
    const r = await executeRun(d, run);
    expect(r.phases[0]!.outputTail).not.toContain('supersecretvalue123');
  });
  it('rejects supervisor files outside the fixed list (schema), treating the result as invalid', async () => {
    const { d } = deps({ stdout: sup({ files: { '../../etc/passwd': b64('x') } }) });
    expect((await executeRun(d, run)).status).toBe('error');
  });
  it('snapshot fetch failure and runtime exceptions are errors; cleanup always runs', async () => {
    const a = deps({}, async () => { throw new Error('s3'); });
    expect((await executeRun(a.d, run)).notes).toContain('snapshot_fetch_failed');
    const b = deps(new Error('boom'));
    expect((await executeRun(b.d, run)).status).toBe('error');
    expect(b.cleanup).toHaveBeenCalledWith(run.runId);
  });
  it('proxy requested but not configured: runs with network none and says so', async () => {
    const { d } = deps({ stdout: sup() });
    const r = await executeRun(d, { ...run, allowRegistryProxy: true, registryProxyUrl: 'http://p:8080/' });
    expect(r.notes).toContain('registry_proxy_unavailable');
    expect(r.phases[0]!.networkMode).toBe('none');
  });
});
