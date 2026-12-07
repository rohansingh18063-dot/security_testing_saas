import { formatDateTime } from "@/components/projects/format";
import { hostLabel, resultStatusCopy } from "@/lib/live/format";
import { resultReasonCopy } from "@/lib/live/gates";
import { runContext } from "@/lib/live/provenance";
import type { LiveRunResultDto, MeasurementContext } from "@/lib/live/types";

export const MEASURED_RUNNER_NOTE = "Measured from the platform runner network, not your visitors.";

/**
 * The MEASURED label. Rendered only for runs that passed classifyRun() === "measured"; it always states the site, the
 * environment and the date, so a number never appears without where and when it was taken.
 * `measured={false}` swaps the badge for RUN RECORD: the run finished and is described, but no number is claimed.
 */
export function MeasuredLabel({ context, measured = true }: { context: MeasurementContext; measured?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-performance-amber-900" data-testid="measured-label">
      <span className="inline-flex items-center rounded-full border border-performance-amber-200 bg-performance-amber-100 px-2.5 py-1 font-semibold tracking-wide">
        {measured ? "MEASURED" : "RUN RECORD"}
      </span>
      <span>Site: {hostLabel(context.targetHost)}</span>
      <span>Environment: {context.environment}</span>
      <span>Taken: {context.measuredAt ? formatDateTime(context.measuredAt) : "unknown"}</span>
      {context.tool ? <span>Tool: {context.tool}</span> : null}
    </div>
  );
}

/** The ESTIMATE label: modelled numbers. No real slow network or real load was applied. */
export function EstimateLabel() {
  return (
    <span
      data-testid="estimate-label"
      className="inline-flex items-center rounded-full border border-dashed border-slate-400 bg-white px-2.5 py-1 text-xs font-semibold tracking-wide text-slate-700"
    >
      ESTIMATE modelled, not taken from a real run
    </span>
  );
}

/** Shown in place of a run that lacks an environment, host or date (or is modelled): it is not promoted to "measured". */
export function IncompleteNotice({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700" data-testid="incomplete-notice">
      {count} result{count === 1 ? "" : "s"} arrived without a recorded environment or date, or {count === 1 ? "was" : "were"} modelled, so{" "}
      {count === 1 ? "it is" : "they are"} not shown as measured.
    </p>
  );
}

/** A run that was killed, failed or did not run. No number is shown, whatever the payload held. Never green. */
export function NotRunNotice({ run }: { run: LiveRunResultDto }) {
  const ctx = runContext(run);
  return (
    <article className="space-y-2 rounded-xl border border-dashed border-slate-300 bg-white p-4" data-testid="not-run" data-status={run.status}>
      <p className="text-sm font-semibold">Not measured</p>
      <p className="text-sm">{resultStatusCopy(run.status)}.</p>
      {run.reasonCode ? <p className="text-sm text-slate-700">{resultReasonCopy(run.reasonCode)}</p> : null}
      <p className="text-xs text-slate-600">
        Site: {hostLabel(ctx.targetHost)} · Recorded: {ctx.measuredAt ? formatDateTime(ctx.measuredAt) : "unknown"} · Not run is not the same as passed.
      </p>
    </article>
  );
}
