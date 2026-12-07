// Keeps MEASURED and ESTIMATE apart, using the staged 5b contract (LiveRunResultDto). Pure, unit-tested.
//
// Rules:
//  - Numbers are shown as MEASURED only for a run whose status is 'completed' or 'aborted_error_rate' AND that carries a host,
//    an environment (runner + tool version) and a valid measuredAt. Anything else is held back and counted.
//  - A run that was killed, failed or was unavailable shows its reason and NO numbers, whatever the payload holds.
//  - A Lighthouse run whose throttling was simulated is modelled, not measured: it is never promoted, even if numbers
//    arrive in `measurements` (the API files those under `estimates`).
//  - Items inside run.measurements must have basis 'measured'; items inside run.estimates must have basis 'estimate'.
//    A stray item of the other kind is dropped, never relabelled.

import type {
  LiveEnvironment,
  LiveEstimate,
  LiveMeasurement,
  LiveResultStatus,
  LiveRunResultDto,
  LiveTool,
  MeasurementContext,
  RunKind,
} from "./types";

/** Statuses that may carry numbers. 'aborted_error_rate' is partial data and is labelled as such by the panels. */
const DATA_STATUSES: readonly LiveResultStatus[] = ["completed", "aborted_error_rate"];

export const TOOL_LABEL: Record<LiveTool, string> = {
  lighthouse: "Lighthouse page-load measurement",
  zap_baseline: "ZAP passive baseline scan",
  playwright_axe: "Browser crawl and accessibility check",
  k6: "k6 load test",
};

const THROTTLE_COPY: Record<NonNullable<LiveEnvironment["throttlingMethod"]>, string> = {
  provided: "no throttling added (real runner network)",
  devtools: "browser-level throttling",
  simulate: "simulated (modelled) throttling",
};

const has = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;
const validDate = (s: unknown): boolean => has(s) && !Number.isNaN(Date.parse(s));

/** Plain-language environment line from the structured environment. Null when the runner or tool version is missing. */
export function environmentText(env: LiveEnvironment | null | undefined): string | null {
  if (!env || !has(env.runner) || !has(env.toolVersion)) return null;
  const parts = [env.runner.trim(), `tool version ${env.toolVersion.trim()}`];
  if (env.throttlingMethod) parts.push(THROTTLE_COPY[env.throttlingMethod] ?? "throttling not recognised");
  if (env.formFactor) parts.push(`${env.formFactor} device emulation`);
  if (has(env.note)) parts.push(env.note.trim());
  return parts.join("; ");
}

export function runContext(run: LiveRunResultDto): MeasurementContext {
  return {
    runId: run.id,
    targetHost: has(run.host) ? run.host : null,
    environment: environmentText(run.environment),
    measuredAt: has(run.measuredAt) ? run.measuredAt : null,
    tool: TOOL_LABEL[run.tool] ?? null,
  };
}

/** True when host, environment and a valid date are all present. */
export function contextIsComplete(ctx: MeasurementContext): boolean {
  return has(ctx.targetHost) && has(ctx.environment) && validDate(ctx.measuredAt);
}

export function classifyRun(run: LiveRunResultDto): RunKind {
  if (!DATA_STATUSES.includes(run.status)) return "not_run"; // killed, failed, unavailable, or a status this build does not know
  if (!contextIsComplete(runContext(run))) return "incomplete";
  if (run.environment?.throttlingMethod === "simulate" && (run.measurements?.length ?? 0) > 0) return "incomplete";
  return "measured";
}

export interface ShownRun {
  run: LiveRunResultDto;
  kind: "measured" | "not_run";
}

export interface RunSplit {
  /** Newest first. Measured runs and not-run records; incomplete runs are not here. */
  shown: ShownRun[];
  incomplete: LiveRunResultDto[];
}

const time = (r: LiveRunResultDto): number => {
  const t = Date.parse(r.measuredAt);
  return Number.isNaN(t) ? 0 : t;
};

/** The runs of one tool, newest first, split by how they may be presented. Runs of other tools are ignored. */
export function splitRuns(runs: readonly LiveRunResultDto[], tool: LiveTool): RunSplit {
  const shown: ShownRun[] = [];
  const incomplete: LiveRunResultDto[] = [];
  for (const run of runs) {
    if (run.tool !== tool) continue;
    const kind = classifyRun(run);
    if (kind === "incomplete") incomplete.push(run);
    else shown.push({ run, kind });
  }
  shown.sort((a, b) => time(b.run) - time(a.run));
  return { shown, incomplete };
}

export interface Filtered<T> {
  kept: T[];
  /** Items of the wrong basis that were dropped. */
  dropped: number;
}

/** Only items with basis 'measured' may appear in a measured panel. */
export function onlyMeasurements(items: readonly LiveMeasurement[] | null | undefined): Filtered<LiveMeasurement> {
  const list = items ?? [];
  const kept = list.filter((m) => m.basis === "measured");
  return { kept, dropped: list.length - kept.length };
}

/** Only items with basis 'estimate' may appear in the estimate panel. */
export function onlyEstimates(items: readonly LiveEstimate[] | null | undefined): Filtered<LiveEstimate> {
  const list = items ?? [];
  const kept = list.filter((m) => m.basis === "estimate");
  return { kept, dropped: list.length - kept.length };
}
