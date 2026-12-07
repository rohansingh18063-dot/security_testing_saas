import { onlyMeasurements, runContext, splitRuns } from "@/lib/live/provenance";
import { groupMeasurementsByPage, isPageSpeedMetric } from "@/lib/live/results";
import type { LiveRunResultDto } from "@/lib/live/types";
import { IncompleteNotice, MEASURED_RUNNER_NOTE, MeasuredLabel, NotRunNotice } from "./MeasuredLabel";

const MAX_SHOWN = 5;

/**
 * Lighthouse runs (tool 'lighthouse'). Each card is one run on one site, labelled MEASURED with environment and date.
 * Only measurements with basis 'measured' are listed here; modelled numbers live in the Estimates panel.
 * Lab data from one run is a snapshot, not what real visitors experienced; the copy says so.
 */
export function LighthousePanel({ runs }: { runs: readonly LiveRunResultDto[] }) {
  const { shown, incomplete } = splitRuns(runs, "lighthouse");
  return (
    <div className="space-y-3" data-testid="lighthouse-panel">
      {shown.length === 0 ? (
        <p className="text-sm text-slate-700" data-testid="lighthouse-empty">
          No measured Lighthouse run yet. Not run is not the same as passed.
        </p>
      ) : (
        shown.slice(0, MAX_SHOWN).map(({ run, kind }) => {
          if (kind === "not_run") return <NotRunNotice key={run.id} run={run} />;
          const { kept, dropped } = onlyMeasurements(run.measurements);
          const groups = groupMeasurementsByPage(kept, isPageSpeedMetric);
          const hasNumbers = groups.length > 0;
          return (
            <article key={run.id} className="space-y-3 rounded-xl border border-performance-amber-200 bg-white p-4" data-testid="lighthouse-run">
              <MeasuredLabel context={runContext(run)} measured={hasNumbers} />
              <p className="text-xs text-slate-600">
                {MEASURED_RUNNER_NOTE} {run.environment.formFactor ? `Simulated ${run.environment.formFactor} device. ` : ""}This is one lab run, not what every
                visitor experiences.
              </p>
              {hasNumbers ? (
                groups.map((g) => (
                  <div key={g.pagePath ?? "run"} className="space-y-2">
                    <h4 className="break-all text-sm font-semibold">{g.pagePath ?? "Whole run (no page path recorded)"}</h4>
                    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                      {g.rows.map((r) => (
                        <Stat key={r.metric} label={r.label} value={r.value} />
                      ))}
                    </dl>
                  </div>
                ))
              ) : (
                <p className="text-sm" data-testid="lighthouse-no-numbers">
                  This run recorded no measured numbers. Any modelled numbers are listed separately as estimates.
                </p>
              )}
              {dropped > 0 ? (
                <p className="text-xs text-slate-600" data-testid="dropped-notice">
                  {dropped} value{dropped === 1 ? "" : "s"} in this run were not labelled as measured and are not shown here.
                </p>
              ) : null}
            </article>
          );
        })
      )}
      {shown.length > MAX_SHOWN ? <p className="text-xs text-slate-600">Showing the newest {MAX_SHOWN} of {shown.length} runs.</p> : null}
      <IncompleteNotice count={incomplete.length} />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-performance-amber-50 p-3">
      <dt className="text-xs text-slate-600">{label}</dt>
      <dd className="mt-0.5 font-semibold">{value}</dd>
    </div>
  );
}
