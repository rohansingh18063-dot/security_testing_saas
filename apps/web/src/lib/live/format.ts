// Display helpers for live results. Pure. Missing numbers print "Not measured", never 0 and never a guess.

import type { LiveCaps, LiveResultStatus, LiveStopReason } from "./types";

export const NOT_MEASURED = "Not measured";

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return NOT_MEASURED;
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

/** Lighthouse category score, 0 to 100. */
export function formatScore(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score) || score < 0 || score > 100) return NOT_MEASURED;
  return String(Math.round(score));
}

/** Cumulative layout shift is unitless. */
export function formatCls(cls: number | null | undefined): string {
  if (cls === null || cls === undefined || !Number.isFinite(cls) || cls < 0) return NOT_MEASURED;
  return cls.toFixed(3);
}

/** rate 0..1 -> "2.5 %". */
export function formatRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate) || rate < 0 || rate > 1) return NOT_MEASURED;
  return `${(rate * 100).toFixed(rate > 0 && rate < 0.001 ? 3 : 1)} %`;
}

export function formatCount(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n) || n < 0) return NOT_MEASURED;
  return n.toLocaleString("en-US");
}

export function formatRps(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n) || n < 0) return NOT_MEASURED;
  return `${n.toFixed(1)} requests/s`;
}

/** Plain rows for a caps table, used for both a target's limits and a run's "caps used". */
export function capsRows(caps: LiveCaps): { label: string; value: string }[] {
  return [
    { label: "Requests per second (max)", value: String(caps.maxRps) },
    { label: "Simulated users at once (max)", value: String(caps.maxConcurrentUsers) },
    { label: "Run length (max)", value: `${caps.maxDurationSeconds} s` },
    { label: "Total requests (max)", value: caps.maxTotalRequests.toLocaleString("en-US") },
  ];
}

// Exhaustive over the shared LiveStopReason list: adding a reason there is a type error here until it has copy.
const STOP_COPY: Record<LiveStopReason, string> = {
  completed: "Finished normally",
  kill_switch_global: "Stopped by the platform-wide stop",
  kill_switch_org: "Stopped by your organisation's stop",
  target_revoked: "Stopped because the site was revoked",
  verification_expired: "Stopped because ownership verification expired",
  cap_exceeded: "Stopped at a request limit",
  duration_exceeded: "Stopped at the time limit",
  heartbeat_lost: "Stopped because the scanner stopped reporting",
  worker_error: "Stopped by a scanner error",
  flag_disabled: "Stopped because live scanning was switched off",
  opt_in_withdrawn: "Stopped because an owner turned live scanning off",
};

export function stopReasonCopy(r: LiveStopReason | null | undefined): string {
  if (!r) return "Stop reason not recorded";
  return STOP_COPY[r] ?? "Stopped";
}

/** Copy for a code only when it is a known stop reason (used for audit-trail and result reason codes). */
export function knownStopReasonCopy(code: string | null | undefined): string | null {
  if (!code) return null;
  return (STOP_COPY as Record<string, string | undefined>)[code] ?? null;
}

// Exhaustive over the shared LiveResultStatus list (5b).
const RESULT_STATUS_COPY: Record<LiveResultStatus, string> = {
  completed: "Finished normally",
  aborted_error_rate: "Stopped itself because too many requests failed. The numbers describe only the part that ran",
  killed: "Stopped before it finished. No numbers are kept from a stopped run",
  failed: "The tool failed or its output could not be read. No result is claimed",
  unavailable: "Did not run. Nothing was measured",
};

export function resultStatusCopy(s: string | null | undefined): string {
  if (!s) return "Status not recorded";
  return (RESULT_STATUS_COPY as Record<string, string | undefined>)[s] ?? "Status not recognised. No result is claimed";
}

/** A run that did not finish normally is partial: its numbers describe only the part that ran. */
export function isPartialStatus(status: string | null | undefined): boolean {
  return status !== "completed";
}

/** ISO host string for display; the API already returns host-only, this just guards against nulls. */
export function hostLabel(host: string | null | undefined): string {
  return host && host.length > 0 ? host : "unknown site";
}
