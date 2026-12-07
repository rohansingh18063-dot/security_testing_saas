import { LIVE_HARD_CAPS, LOAD_LIMITS, type LiveCaps } from '@audit/shared';

/**
 * Pure planner for the k6 run. The caps come from the 5a lease (already min()-ed with org/target overrides and the
 * platform hard caps by the API); we clamp AGAIN here so a bug or tampered lease can never raise a limit.
 *
 * The plan is passed to the container as K6_PROFILE (JSON) and k6/script.js clamps it a third time against the
 * hard numbers it is also given (K6_MAX_VUS, K6_MAX_REQUESTS, ...), so no single layer is trusted alone.
 */

export interface LoadStage {
  durationSeconds: number;
  /** Target number of simulated visitors at the end of the stage. */
  target: number;
}

export interface LoadProfile {
  vus: number;
  stages: LoadStage[];
  totalSeconds: number;
  /** Each virtual user sleeps this long after every request, so total rate stays <= maxRps. */
  sleepSeconds: number;
  maxRps: number;
  maxTotalRequests: number;
  abortErrorRate: number;
  minSampleBeforeAbort: number;
}

const RAMP_STEPS = Math.ceil(1 / LOAD_LIMITS.rampStageShare); // 3 steps: each adds at most ~34% of the VU cap

export function planLoadProfile(caps: LiveCaps): LoadProfile {
  const vus = clampInt(caps.maxConcurrentUsers, 1, LIVE_HARD_CAPS.maxConcurrentUsers);
  const maxRps = clampInt(caps.maxRps, 1, LIVE_HARD_CAPS.maxRps);
  const maxTotalRequests = clampInt(caps.maxTotalRequests, 1, LIVE_HARD_CAPS.maxTotalRequests);
  const total = clampInt(caps.maxDurationSeconds, LOAD_LIMITS.minDurationSeconds, LIVE_HARD_CAPS.maxDurationSeconds);

  // Ramp up in RAMP_STEPS equal steps, hold, then one ramp-down stage. Stage length shrinks for short runs so the
  // sum never exceeds `total` (the lease expires hard at total + grace; a longer plan would be killed mid-ramp).
  const stageSec = Math.max(1, Math.min(LOAD_LIMITS.rampStageSeconds, Math.floor(total / (2 * RAMP_STEPS + 1))));
  const stages: LoadStage[] = [];
  for (let i = 1; i <= RAMP_STEPS; i++) stages.push({ durationSeconds: stageSec, target: Math.ceil((vus * i) / RAMP_STEPS) });
  const hold = total - (RAMP_STEPS + 1) * stageSec;
  stages.push({ durationSeconds: hold, target: vus });
  stages.push({ durationSeconds: stageSec, target: 0 });

  return {
    vus,
    stages,
    totalSeconds: stages.reduce((s, x) => s + x.durationSeconds, 0),
    // vus requests are in flight at most; pacing by sleep keeps rate below maxRps even for fast responses.
    sleepSeconds: Math.max(0.05, Math.round((vus / maxRps) * 1000) / 1000),
    maxRps,
    maxTotalRequests,
    abortErrorRate: LOAD_LIMITS.abortErrorRate,
    minSampleBeforeAbort: LOAD_LIMITS.minSampleBeforeAbort,
  };
}

function clampInt(v: number, min: number, max: number): number {
  const n = Number.isFinite(v) ? Math.trunc(v) : min;
  return Math.min(Math.max(n, min), max);
}
