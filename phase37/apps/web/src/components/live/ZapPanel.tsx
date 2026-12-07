import Link from "next/link";
import { isPartialStatus, resultStatusCopy } from "@/lib/live/format";
import { runContext, splitRuns } from "@/lib/live/provenance";
import type { LiveRunResultDto } from "@/lib/live/types";
import { IncompleteNotice, MeasuredLabel, NotRunNotice } from "./MeasuredLabel";

const MAX_SHOWN = 3;

/**
 * ZAP passive baseline runs (tool 'zap_baseline'). The results endpoint carries the run record only (status, site,
 * environment, date). The alerts themselves are ordinary findings of module 07 and are read from the Findings page, not from
 * live-results, so this panel never says "no issues": it cannot know. It says what ran, and that a passive scan cannot prove
 * a site is secure. Titles and paths from the target are never shown here.
 */
export function ZapPanel({ runs }: { runs: readonly LiveRunResultDto[] }) {
  const { shown, incomplete } = splitRuns(runs, "zap_baseline");
  return (
    <div className="space-y-3" data-testid="zap-panel">
      {shown.length === 0 ? (
        <p className="text-sm text-slate-700" data-testid="zap-empty">
          No ZAP baseline scan yet. Not run is not the same as passed.
        </p>
      ) : (
        shown.slice(0, MAX_SHOWN).map(({ run, kind }) => {
          if (kind === "not_run") return <NotRunNotice key={run.id} run={run} />;
          const partial = isPartialStatus(run.status);
          return (
            <article key={run.id} className="space-y-3 rounded-xl border border-performance-amber-200 bg-white p-4" data-testid="zap-run">
              <MeasuredLabel context={runContext(run)} />
              {partial ? (
                <p className="rounded-lg border border-performance-amber-200 bg-performance-amber-50 p-3 text-sm text-performance-amber-900" data-testid="zap-partial">
                  {resultStatusCopy(run.status)}. The scan is incomplete, so the absence of an alert means nothing.
                </p>
              ) : (
                <p className="text-sm" data-testid="zap-completed">
                  The passive baseline scan finished. Its alerts are listed with your other findings under module 07.
                </p>
              )}
              <p className="text-xs text-slate-600">
                A passive scan only watches the traffic it makes. It cannot prove the site is secure, and it is not a penetration test.
              </p>
              <p className="text-sm">
                <Link href="/findings" className="text-performance-amber-700 underline">
                  Open findings
                </Link>
              </p>
            </article>
          );
        })
      )}
      {shown.length > MAX_SHOWN ? <p className="text-xs text-slate-600">Showing the newest {MAX_SHOWN} of {shown.length} scans.</p> : null}
      <IncompleteNotice count={incomplete.length} />
    </div>
  );
}
