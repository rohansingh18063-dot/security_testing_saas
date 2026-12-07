import { formatDateTime } from "@/components/projects/format";
import { hostLabel } from "@/lib/live/format";
import { onlyEstimates } from "@/lib/live/provenance";
import { formatMetric, metricLabel } from "@/lib/live/results";
import type { LiveRunResultDto } from "@/lib/live/types";
import { EstimateLabel } from "./MeasuredLabel";

const METHOD_COPY: Record<string, string> = {
  lighthouse_simulated_throttling: "Lighthouse modelled a slow device and network with simulated throttling. No real slow network was applied.",
};

/**
 * Modelled numbers (LiveEstimate, basis 'estimate') that the live runners stored in their own table. Kept in their own
 * panel, dashed and labelled ESTIMATE. They are never merged into a measured panel and never shown as measured. Only items
 * whose basis really is 'estimate' are listed. Runs that did not finish carry no estimates (the API clears them).
 */
export function EstimatesPanel({ runs }: { runs: readonly LiveRunResultDto[] }) {
  const withEstimates = runs
    .filter((r) => r.status === "completed" || r.status === "aborted_error_rate")
    .map((r) => ({ run: r, ...onlyEstimates(r.estimates) }))
    .filter((x) => x.kept.length > 0);
  return (
    <div className="space-y-3" data-testid="estimates-panel">
      <p className="text-sm text-slate-700">
        These numbers were modelled, not taken from a real run. They show roughly what a slower device or network might see, not how fast the running
        site actually is.
      </p>
      {withEstimates.length === 0 ? (
        <p className="text-sm text-slate-700" data-testid="estimates-empty">
          No modelled estimates for this audit.
        </p>
      ) : (
        <ul className="space-y-2">
          {withEstimates.map(({ run, kept }) => (
            <li key={run.id} className="space-y-2 rounded-xl border border-dashed border-slate-300 bg-white p-3" data-testid="estimates-run">
              <div className="flex flex-wrap items-center gap-2">
                <EstimateLabel />
                <span className="text-xs text-slate-600">
                  Site: {hostLabel(run.host)} · Modelled {run.measuredAt ? formatDateTime(run.measuredAt) : "at an unknown time"}
                </span>
              </div>
              <p className="text-xs text-slate-600">{[...new Set(kept.map((e) => METHOD_COPY[e.method] ?? "Modelled by the tool."))].join(" ")}</p>
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                {kept.map((e, i) => (
                  <div key={`${e.pagePath ?? "run"}-${e.metric}-${i}`} className="rounded-lg bg-slate-50 p-3">
                    <dt className="text-xs text-slate-600">
                      {metricLabel(e.metric)}
                      {e.pagePath ? <span className="break-all"> ({e.pagePath})</span> : null}
                    </dt>
                    <dd className="mt-0.5 font-semibold">{formatMetric(e)} (estimate)</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
