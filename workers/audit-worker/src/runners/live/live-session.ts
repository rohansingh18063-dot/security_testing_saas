import { mkdir, mkdtemp, rm, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  LIVE_KILL_POLL_SECONDS,
  LIVE_HEARTBEAT_MISS_LIMIT,
  LIVE_LEASE_GRACE_SECONDS,
  LIVE_TOOL_CHECK,
  LIVE_TOOL_INFO,
  deriveLiveCheckOutcome,
  type CheckOutcome,
  type LiveCaps,
  type LiveEnvironment,
  type LiveEstimate,
  type LiveLoadResult,
  type LiveMeasurement,
  type LivePage,
  type LiveRefusalReason,
  type LiveResultIngest,
  type LiveResultStatus,
  type LiveStopReason,
  type LiveTool,
  type NormalizedFinding,
} from '@audit/shared';
import { log, logError } from '../../log.js';
import { ModuleError, type ModuleRunContext } from '../../runner.js';
import { ContainerError } from '../../sandbox/container.js';
import type { LiveApi } from './live-api.js';

/**
 * One live tool run, end to end. Every live runner goes through runLiveTool so the safety order is identical:
 *
 *   flag on? -> audit has a target? -> image present? -> 5a guard authorises (lease, pinned ip, caps)
 *   -> heartbeat loop (kill switch polled every LIVE_KILL_POLL_SECONDS; silence = stop) -> run container
 *   -> finish the lease -> post result + findings -> derive the honest check outcome.
 *
 * Nothing starts before the guard answers 'allow'; the API validates the lease AGAIN when the result arrives
 * (LiveTargetGuard.assertAllowed, apps/api/src/live-results). Any doubt resolves to 'not_assessed', never 'passed'.
 */

/** What a tool's execute() hands back. Parsers already bounded and sanitised everything in here. */
export interface ToolOutput {
  status: Extract<LiveResultStatus, 'completed' | 'aborted_error_rate' | 'failed'>;
  reasonCode?: string;
  environment: LiveEnvironment;
  measuredAt: string;
  startedAt: string;
  measurements: LiveMeasurement[];
  estimates: LiveEstimate[];
  pages: LivePage[];
  load?: LiveLoadResult;
  findings: NormalizedFinding[];
  scanner: string;
  scannerVersion: string;
  findingCounts?: Record<string, number>;
  /** Requests this run sent (conservative; see each runner). Reported to the lease for the request cap. */
  requestsMade: number;
  /** Stored rows that count as "something was assessed" (measurements, pages, or 1 for a clean passive scan). */
  dataPoints: number;
}

export interface Lease {
  leaseId: string;
  targetId: string;
  origin: string;
  scheme: 'https' | 'http';
  host: string;
  port: number;
  pinnedIp: string;
  caps: LiveCaps;
}

export interface ToolSpec {
  tool: LiveTool;
  /** Image the tool needs; checked before asking for a lease so a missing image never consumes one. */
  image: string;
  /** Set by the runner when local configuration makes the run impossible (no egress network configured, ...). */
  unavailable?: { reasonCode: string; reason: string };
  /** Builds the lease request (caps asked for are always clamped by the API; this only asks for less). */
  requested?: Partial<LiveCaps>;
  /** Runs the container and parses its output. Must honour `signal` and must not post anything itself. */
  execute(a: { lease: Lease; signal: AbortSignal; outDir: string }): Promise<ToolOutput>;
}

export interface LiveSessionDeps {
  api: LiveApi;
  env: NodeJS.ProcessEnv;
  imageExists: (image: string) => Promise<boolean>;
  /** Where per-run output directories are created. */
  tmpRoot?: string;
  /** Test seam for the heartbeat period (ms). Default LIVE_KILL_POLL_SECONDS. */
  heartbeatMs?: number;
}

export interface LiveToolResult {
  tool: LiveTool;
  checkId: string;
  outcome: CheckOutcome;
  reasonCode?: string;
  reason?: string;
  findingsPosted: number;
  /** Set when the guard or the environment stopped us before any traffic was sent. */
  notStarted: boolean;
}

/** Same rule as the API: exactly 'true' turns the feature on; anything else (typo, 'TRUE', '1') is off. */
export function liveFeatureOn(env: NodeJS.ProcessEnv): boolean {
  return env.FEATURE_LIVE_SCAN_ENABLED === 'true';
}

const REFUSAL_TEXT: Partial<Record<LiveRefusalReason, string>> = {
  feature_disabled: 'Live scanning is switched off on this platform.',
  global_kill_switch: 'Live scanning is paused platform-wide.',
  org_kill_switch: 'Live scanning is paused for your organisation.',
  org_not_opted_in: 'Your organisation has not turned on live scanning.',
  g5_not_acknowledged: 'The live-scan responsibility statement has not been accepted.',
  target_not_verified: 'The site has not been verified as yours.',
  verification_expired: 'The ownership check of the site has expired and needs to be repeated.',
  target_address_forbidden: 'The site points to an address live scans may never contact.',
  caps_exceeded: 'The requested load is above the allowed limits.',
  cooldown_active: 'This site was tested very recently; try again later.',
  frequency_limit: 'The daily limit of live runs for this site or organisation was reached.',
  concurrency_limit: 'Another live run is already in progress.',
};

const notAssessed = (tool: LiveTool, reasonCode: string, reason: string): LiveToolResult => ({
  tool,
  checkId: LIVE_TOOL_CHECK[tool].checkId,
  outcome: 'not_assessed',
  reasonCode,
  reason,
  findingsPosted: 0,
  notStarted: true,
});

export async function runLiveTool(spec: ToolSpec, ctx: ModuleRunContext, deps: LiveSessionDeps): Promise<LiveToolResult> {
  const { tool } = spec;
  const info = LIVE_TOOL_INFO[tool];

  // 1. Feature flag (the API checks it too and refuses with feature_disabled).
  if (!liveFeatureOn(deps.env)) {
    return notAssessed(tool, 'feature_disabled', 'Live scanning is switched off on this platform, so nothing was tested.');
  }

  // 2. Which target? Chosen when the audit was planned; none = honest "not assessed".
  const plan = await deps.api.getPlan(ctx.auditId);
  if (plan.targetId === null) {
    return notAssessed(tool, 'no_live_target', 'No verified live site was chosen for this audit, so nothing was tested.');
  }

  if (spec.unavailable) return notAssessed(tool, spec.unavailable.reasonCode, spec.unavailable.reason);

  // 3. Image present? (Missing tool image is an infrastructure fact, not a pass.)
  if (!(await deps.imageExists(spec.image))) {
    return notAssessed(tool, 'live_image_missing', 'The live test tool is not installed on this platform, so nothing was tested.');
  }

  // 4. The guard. Fails closed: any non-'allow' answer is a refusal.
  const auth = await deps.api.authorize({
    targetId: plan.targetId,
    runKind: info.leaseKind,
    auditId: ctx.auditId,
    ...(spec.requested ? { requested: spec.requested } : {}),
  });
  if (auth.decision !== 'allow') {
    return notAssessed(tool, `live_refused_${auth.reason}`, REFUSAL_TEXT[auth.reason] ?? 'The live safety checks did not allow this run.');
  }
  const lease: Lease = {
    leaseId: auth.leaseId,
    targetId: plan.targetId,
    scheme: auth.scheme,
    host: auth.host,
    port: auth.port,
    origin: originOf(auth.scheme, auth.host, auth.port),
    pinnedIp: auth.pinnedIp,
    caps: auth.caps,
  };

  // 5. From here on traffic may flow, so a lease must always be closed (finally below).
  const stopper = new AbortController();
  let stopReason: LiveStopReason | null = null;
  let requestsMade = 0;
  const heartbeat = startHeartbeat(deps, lease, (r) => {
    stopReason = r;
    stopper.abort();
  }, () => requestsMade);
  const hardLimitMs = (lease.caps.maxDurationSeconds + LIVE_LEASE_GRACE_SECONDS) * 1000;
  const signal = AbortSignal.any([ctx.signal, stopper.signal, AbortSignal.timeout(hardLimitMs)]);

  const root = deps.tmpRoot ?? tmpdir();
  await mkdir(root, { recursive: true });
  const outDir = await mkdtemp(join(root, `live-${tool}-`));
  // The container user differs from the host user; the directory holds nothing but this tool's own output.
  await chmod(outDir, 0o777);

  let output: ToolOutput | null = null;
  let killed = false;
  let failedWith: string | null = null;
  try {
    // The heartbeat can fire while the temp dir is being made: an already-aborted signal never emits 'abort' again.
    if (signal.aborted) throw new ContainerError('aborted', 'stopped before the tool started');
    output = await spec.execute({ lease, signal, outDir });
    requestsMade = output.requestsMade;
  } catch (e) {
    if (e instanceof ContainerError && (e.kind === 'aborted' || e.kind === 'timeout')) {
      killed = true; // kill switch, lost heartbeat, job cancel or the hard time limit
    } else if (e instanceof ContainerError && e.kind === 'unreachable') {
      failedWith = 'docker_unreachable';
    } else {
      failedWith = 'tool_error';
    }
  } finally {
    heartbeat.stop();
    await rm(outDir, { recursive: true, force: true }).catch(() => undefined);
    // Close the lease whatever happened. A failure here is logged by code only; the API expires the lease anyway.
    await deps.api
      .finish({ leaseId: lease.leaseId, requestsMade, outcome: failedWith === null && !killed ? 'completed' : 'worker_error' })
      .catch(() => logError('live finish call failed', { tool }));
  }
  if (ctx.signal.aborted) throw new ModuleError('tool', 'Audit cancelled');

  // 6. Turn what happened into one honest result.
  const status: LiveResultStatus = killed ? 'killed' : failedWith !== null || output === null ? 'failed' : output.status;
  // stopReason is assigned from the heartbeat callback, which TypeScript's flow analysis cannot see: cast it.
  const stoppedBy = stopReason as LiveStopReason | null;
  const reasonCode = killed ? (stoppedBy ?? 'live_run_stopped') : failedWith ?? output?.reasonCode;
  const now = new Date().toISOString();
  const partial = status === 'completed' || status === 'aborted_error_rate' ? output : null;

  const body: LiveResultIngest = {
    leaseId: lease.leaseId,
    auditId: ctx.auditId,
    targetId: lease.targetId,
    tool,
    status,
    ...(reasonCode && /^[a-z0-9_]{1,60}$/.test(reasonCode) ? { reasonCode } : {}),
    environment: output?.environment ?? { runner: 'live runner container on the platform host', toolVersion: 'unknown' },
    startedAt: output?.startedAt ?? now,
    measuredAt: output?.measuredAt ?? now,
    requestsMade,
    measurements: partial?.measurements ?? [],
    estimates: partial?.estimates ?? [],
    pages: partial?.pages ?? [],
    ...(partial?.load ? { load: partial.load } : {}),
    ...(partial?.findingCounts ? { findingCounts: partial.findingCounts } : {}),
  };
  const posted = await deps.api.postResult(body);
  // The API re-validates the guard at ingest; if it downgraded the result (kill switch flipped mid-run, verification
  // expired) the findings of that run must not enter the findings table either. (Test fakes may return void.)
  const downgradedByApi = !!posted && posted.downgraded === true;

  // Findings only when the tool ran to its end (or aborted itself on a real finding). Partial scope = no findings
  // posted and no pass: the check becomes not_assessed.
  let findingsPosted = 0;
  if (partial && !downgradedByApi && partial.findings.length > 0) {
    const r = await ctx.api.postFindings(ctx.auditId, {
      moduleId: info.moduleId,
      scanner: partial.scanner,
      scannerVersion: partial.scannerVersion,
      findings: partial.findings,
    } as Parameters<typeof ctx.api.postFindings>[1]);
    findingsPosted = r.inserted;
  }

  const verdict = downgradedByApi
    ? deriveLiveCheckOutcome({ status: 'killed', reasonCode: 'guard_refused_at_ingest', issueCount: 0, dataPoints: 0 })
    : deriveLiveCheckOutcome({
        status,
        reasonCode,
        issueCount: partial?.findings.length ?? 0,
        dataPoints: partial?.dataPoints ?? 0,
      });
  log('live tool finished', { tool, status, outcome: verdict.outcome, findings: partial?.findings.length ?? 0 });
  return {
    tool,
    checkId: LIVE_TOOL_CHECK[tool].checkId,
    outcome: verdict.outcome,
    reasonCode: verdict.reasonCode,
    reason: verdict.reason,
    findingsPosted,
    notStarted: false,
  };
}

function originOf(scheme: string, host: string, port: number): string {
  const std = (scheme === 'https' && port === 443) || (scheme === 'http' && port === 80);
  return std ? `${scheme}://${host}` : `${scheme}://${host}:${port}`;
}

/**
 * Heartbeat = kill-switch poll. Every period it tells the API how many requests were sent and asks "stop?".
 * stop:true, or LIVE_HEARTBEAT_MISS_LIMIT consecutive failed calls, aborts the run (silence means stop: the API
 * dead-leases a run whose heartbeat is late, so continuing would be traffic without permission).
 */
function startHeartbeat(
  deps: LiveSessionDeps,
  lease: Lease,
  onStop: (r: LiveStopReason) => void,
  progress: () => number,
): { stop: () => void } {
  const periodMs = deps.heartbeatMs ?? LIVE_KILL_POLL_SECONDS * 1000;
  let misses = 0;
  let inFlight = false;
  let stopped = false;
  const timer = setInterval(() => {
    if (stopped || inFlight) return;
    inFlight = true;
    deps.api
      .heartbeat({ leaseId: lease.leaseId, requestsMade: progress(), phase: 'running' })
      .then((r) => {
        misses = 0;
        if (r.stop && !stopped) {
          stopped = true;
          onStop(r.reason ?? 'worker_error');
        }
      })
      .catch(() => {
        misses += 1;
        if (misses >= LIVE_HEARTBEAT_MISS_LIMIT && !stopped) {
          stopped = true;
          onStop('heartbeat_lost');
        }
      })
      .finally(() => {
        inFlight = false;
      });
  }, periodMs);
  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
