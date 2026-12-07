import { capsRows, formatCount, formatMs, formatRate, formatRps, isPartialStatus, resultStatusCopy } from "@/lib/live/format";
import { runContext, splitRuns } from "@/lib/live/provenance";
import type { LiveRunResultDto } from "@/lib/live/types";
import { IncompleteNotice, MEASURED_RUNNER_NOTE, MeasuredLabel, NotRunNotice } from "./MeasuredLabel";

const MAX_SHOWN = 5;

/**
 * k6 load-test runs (tool 'k6'). Numbers come from the run's `load` block, which also carries the caps that were really
 * applied. A run that stopped itself (status aborted_error_rate) is flagged partial. A killed or failed run shows no
 * numbers at all (NotRunNotice).
 */
export function LoadPanel({ runs }: { runs: readonly LiveRunResultDto[] }) {
  const { shown, incomplete } = splitRuns(runs, "k6");
  return (
    <div className="space-y-3" data-testid="load-panel">
      {shown.length === 0 ? (
        <p className="text-sm text-slate-700" data-testid="load-empty">
          No measured load test yet. Load tests are opt-in and only run against a verified site, within strict limits.
        </p>
      ) : (
        shown.slice(0, MAX_SHOWN).map(({ run, kind }) => {
          if (kind === "not_run") return <NotRunNotice key={run.id} run={run} />;
          const load = run.load;
          const partial = isPartialStatus(run.status) || load?.abortedOnErrorRate === true;
          return (
            <article key={run.id} className="space-y-3 rounded-xl border border-performance-amber-200 bg-white p-4" data-testid="load-run">
              <MeasuredLabel context={runContext(run)} measured={load !== null && load !== undefined} />
              <p className="text-xs text-slate-600">{MEASURED_RUNNER_NOTE}</p>
              {partial ? (
                <p className="rounded-lg border border-performance-amber-200 bg-performance-amber-50 p-3 text-sm text-performance-amber-900" data-testid="partial-run">
                  {resultStatusCopy(run.status === "completed" ? "aborted_error_rate" : run.status)}.
                </p>
              ) : null}
              {load ? (
                <>
                  <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                    <Stat label="Typical response (p50)" value={formatMs(load.p50Ms)} />
                    <Stat label="Slow responses (p95)" value={formatMs(load.p95Ms)} />
                    <Stat label="Slowest responses (p99)" value={formatMs(load.p99Ms)} />
                    <Stat label="Failed requests" value={formatRate(load.errorRate)} />
                    <Stat label="Requests sent" value={formatCount(load.requestsTotal)} />
                    <Stat label="Speed reached" value={formatRps(load.requestsPerSecond)} />
                    <Stat label="Simulated users at peak" value={formatCount(load.vusMax)} />
                    <Stat label="Run length" value={Number.isFinite(load.durationSeconds) ? `${Math.round(load.durationSeconds)} s` : "Not measured"} />
                  </dl>
                  <div>
                    <h4 className="text-sm font-semibold">Limits used for this run</h4>
                    {load.caps ? (
                      <ul className="mt-1 grid gap-x-6 text-sm sm:grid-cols-2">
                        {capsRows(load.caps).map((c) => (
                          <li key={c.label}>
                            {c.label}: <span className="font-medium">{c.value}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-sm text-slate-700">The limits used were not recorded.</p>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-sm" data-testid="load-no-numbers">
                  This run recorded no load figures, so none are shown.
                </p>
              )}
              <p className="text-xs text-slate-600">These results describe the tested site at that time only. They do not predict other loads or other environments.</p>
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
