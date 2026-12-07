import { SANDBOX_LIMITS, SANDBOX_REPORT_PATHS } from '@audit/shared';
import type { PhaseResult, SandboxPhase, SandboxResultRequest, SandboxStack } from '@audit/shared';
import { defaultSpec } from './docker-args.js';
import { parseJunit } from './parsers/junit.js';
import { parseLcov } from './parsers/lcov.js';
import type { RunnerConfig } from './config.js';
import { redactOutput } from './redact.js';
import type { SandboxRuntime } from './runtime.js';
import { parseSupervisorOutput } from './supervisor-output.js';

/** What the API's claim endpoint returns (apps/api/src/sandbox/sandbox.service.ts claim()). */
export interface ClaimedRun {
  runId: string;
  stack: SandboxStack;
  phases: SandboxPhase[];
  snapshotObjectKey: string;
  allowRegistryProxy: boolean;
  registryProxyUrl: string | null;
}

export interface RunDeps {
  cfg: Pick<RunnerConfig, 'SANDBOX_IMAGE' | 'SANDBOX_SECCOMP_PROFILE' | 'SANDBOX_APPARMOR_PROFILE' | 'SANDBOX_REGISTRY_NETWORK' | 'SANDBOX_RUNTIME'>;
  runtime: SandboxRuntime;
  /** Fetches the tar.gz snapshot bytes (size-capped). The host never unpacks them. */
  fetchSnapshot(objectKey: string): Promise<Buffer>;
}

const b64ToUtf8 = (s: string): string => Buffer.from(s, 'base64').toString('utf8');

/**
 * Executes ONE claimed run and returns the result to submit. Never throws for customer-code problems; those become
 * statuses. Infrastructure problems return status 'error' with a reason note. Always calls runtime.cleanup().
 * The caller (worker.ts) has already passed the API-side gate in claim().
 */
export async function executeRun(deps: RunDeps, run: ClaimedRun): Promise<SandboxResultRequest> {
  const { cfg, runtime } = deps;
  const runtimeName = runtime.name === 'firecracker' ? 'firecracker' : runtime.name;
  const fail = (note: string): SandboxResultRequest => ({
    status: 'error', runtime: runtimeName, runtimeImageDigest: null, phases: [], tests: null, coverage: null, notes: [note],
  });

  // Registry-proxy mode needs BOTH the run opt-in and an operator-configured internal network + proxy URL.
  const useProxy = run.allowRegistryProxy && !!run.registryProxyUrl && !!cfg.SANDBOX_REGISTRY_NETWORK;
  const notes: string[] = [];
  if (run.allowRegistryProxy && !useProxy) notes.push('registry_proxy_unavailable');

  let snapshot: Buffer;
  try {
    snapshot = await deps.fetchSnapshot(run.snapshotObjectKey);
  } catch {
    return fail('snapshot_fetch_failed');
  }

  // Header line (stack + phases only, validated enums) then the raw tarball. The supervisor owns the argv table.
  const header = Buffer.from(`${JSON.stringify({ v: 1, stack: run.stack, phases: run.phases })}\n`, 'utf8');
  const stdin = Buffer.concat([header, snapshot]);

  const spec = defaultSpec({
    runId: run.runId,
    image: cfg.SANDBOX_IMAGE,
    network: useProxy
      ? { mode: 'registry_proxy', networkName: cfg.SANDBOX_REGISTRY_NETWORK as string, proxyUrl: run.registryProxyUrl as string }
      : { mode: 'none' },
    seccompProfilePath: cfg.SANDBOX_SECCOMP_PROFILE,
    apparmorProfile: cfg.SANDBOX_APPARMOR_PROFILE ?? null,
    runtime: cfg.SANDBOX_RUNTIME === 'docker' ? 'docker' : 'gvisor',
  });

  try {
    const digest = await runtime.imageDigest(cfg.SANDBOX_IMAGE);
    const outcome = await runtime.run(spec, {
      stdin,
      // 3 phases of output tails + two report files, base64 inflated, plus slack.
      maxStdoutBytes: Math.ceil((SANDBOX_LIMITS.outputBytesPerPhase * 3 + SANDBOX_LIMITS.reportFileBytes * 2) * 1.4),
    });

    if (outcome.timedOut) return { ...fail('wall_clock_exceeded'), status: 'timed_out', runtimeImageDigest: digest };
    if (outcome.stdoutOverflow) return { ...fail('output_flood'), status: 'policy_violation', runtimeImageDigest: digest };

    const sup = parseSupervisorOutput(outcome.stdout);
    if (!sup) return { ...fail('no_supervisor_result'), runtimeImageDigest: digest }; // 'error', never a pass

    const phases: PhaseResult[] = sup.phases.map((p) => {
      const red = redactOutput(b64ToUtf8(p.outputB64), 16 * 1024);
      let outcomeCode: PhaseResult['outcome'];
      if (p.skipped) outcomeCode = 'skipped';
      else if (p.timedOut) outcomeCode = 'timed_out';
      else if (p.signal) outcomeCode = 'policy_violation'; // killed by a signal: a limit (OOM/pids/fsize) or the host
      else if (p.exitCode !== 0) outcomeCode = 'nonzero_exit';
      else outcomeCode = p.outputTruncated ? 'output_truncated' : 'ok';
      return {
        phase: p.phase,
        exitCode: p.exitCode,
        outcome: outcomeCode,
        durationMs: p.durationMs,
        networkMode: useProxy ? 'registry_proxy' : 'none',
        outputTail: red.text,
        outputTruncated: p.outputTruncated || red.text.length >= 16 * 1024,
      };
    });
    if (sup.violations.length) notes.push(...sup.violations);

    // Reports: only the fixed path list the schema already enforced; first parseable file of each kind wins.
    let tests = null as SandboxResultRequest['tests'];
    for (const path of SANDBOX_REPORT_PATHS.junit) {
      const raw = sup.files[path];
      if (raw === undefined) continue;
      const r = parseJunit(b64ToUtf8(raw));
      if (r.ok) { tests = r.summary; break; }
      notes.push(`junit_${r.reason}`);
    }
    if (!tests && run.phases.includes('test')) notes.push('no_junit_report');
    let coverage = null as SandboxResultRequest['coverage'];
    for (const path of SANDBOX_REPORT_PATHS.lcov) {
      const raw = sup.files[path];
      if (raw === undefined) continue;
      const r = parseLcov(b64ToUtf8(raw));
      if (r.ok) { coverage = r.summary; break; }
      notes.push(`lcov_${r.reason}`);
    }

    let status: SandboxResultRequest['status'] = 'completed';
    if (phases.some((p) => p.outcome === 'policy_violation') || sup.violations.length) status = 'policy_violation';
    else if (phases.some((p) => p.outcome === 'timed_out')) status = 'timed_out';
    else if (phases.some((p) => p.outcome === 'nonzero_exit')) status = 'failed_phase';

    return {
      status,
      runtime: runtimeName,
      runtimeImageDigest: digest,
      phases,
      tests,
      coverage,
      notes: [...new Set(notes)].slice(0, 20),
    };
  } catch {
    return fail('runtime_error');
  } finally {
    await runtime.cleanup(run.runId); // ephemeral: nothing may survive, even on exceptions
  }
}
