import { formatCount } from "@/lib/live/format";
import { runContext, splitRuns } from "@/lib/live/provenance";
import { a11yTotals, sortPagesForA11y } from "@/lib/live/results";
import type { LiveRunResultDto } from "@/lib/live/types";
import { IncompleteNotice, MEASURED_RUNNER_NOTE, MeasuredLabel, NotRunNotice } from "./MeasuredLabel";

const MAX_SHOWN = 3;
const MAX_PAGES_LISTED = 25;

/**
 * Browser crawl and axe check (tool 'playwright_axe'). The results endpoint carries per-page counts (violations and
 * affected places), not individual rules, so that is what is shown. A page axe did not run on reads "not checked",
 * never "0". Automated rules find only part of the problems, so no run is ever worded as "accessible".
 */
export function A11yLivePanel({ runs }: { runs: readonly LiveRunResultDto[] }) {
  const { shown, incomplete } = splitRuns(runs, "playwright_axe");
  return (
    <div className="space-y-3" data-testid="a11y-panel">
      {shown.length === 0 ? (
        <p className="text-sm text-slate-700" data-testid="a11y-empty">
          No live accessibility run yet. Not run is not the same as passed.
        </p>
      ) : (
        shown.slice(0, MAX_SHOWN).map(({ run, kind }) => {
          if (kind === "not_run") return <NotRunNotice key={run.id} run={run} />;
          const pages = run.pages ?? [];
          const totals = a11yTotals(pages);
          const sorted = sortPagesForA11y(pages);
          return (
            <article key={run.id} className="space-y-3 rounded-xl border border-performance-amber-200 bg-white p-4" data-testid="a11y-run">
              <MeasuredLabel context={runContext(run)} measured={totals.pagesChecked > 0} />
              <p className="text-xs text-slate-600">{MEASURED_RUNNER_NOTE}</p>
              {run.status === "aborted_error_rate" ? (
                <p className="text-sm" data-testid="a11y-partial">This run stopped early, so it covers only part of the site.</p>
              ) : null}
              {totals.pagesListed === 0 ? (
                <p className="text-sm" data-testid="a11y-no-pages">No pages were recorded for this run.</p>
              ) : (
                <>
                  <p className="text-sm" data-testid="a11y-summary">
                    {formatCount(totals.pagesChecked)} page{totals.pagesChecked === 1 ? "" : "s"} checked by the automated rules ·{" "}
                    {formatCount(totals.pagesWithViolations)} with problems · {formatCount(totals.violations)} rule failure
                    {totals.violations === 1 ? "" : "s"} · {formatCount(totals.nodesAffected)} place{totals.nodesAffected === 1 ? "" : "s"} affected
                    {totals.pagesNotChecked > 0 ? ` · ${formatCount(totals.pagesNotChecked)} page${totals.pagesNotChecked === 1 ? "" : "s"} not checked` : ""}
                  </p>
                  <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                    {sorted.slice(0, MAX_PAGES_LISTED).map((p) => (
                      <li key={p.pagePath} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3 text-sm">
                        <span className="break-all font-medium">{p.pagePath}</span>
                        <span className="text-xs text-slate-600">
                          {p.axeViolations === null || p.axeViolations === undefined
                            ? "Not checked"
                            : `${p.axeViolations} rule failure${p.axeViolations === 1 ? "" : "s"}, ${p.axeNodesAffected ?? 0} place${(p.axeNodesAffected ?? 0) === 1 ? "" : "s"}`}{" "}
                          · HTTP {p.httpStatus} · depth {p.depth}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {sorted.length > MAX_PAGES_LISTED ? <p className="text-xs text-slate-600">Showing {MAX_PAGES_LISTED} of {sorted.length} pages.</p> : null}
                  {totals.pagesWithViolations === 0 && totals.pagesChecked > 0 ? (
                    <p className="text-sm">No failures found by the automated rules on the pages that were checked.</p>
                  ) : null}
                </>
              )}
              <p className="text-xs text-slate-600">Automated checks cannot find every accessibility problem. This is not a statement that the site is accessible.</p>
            </article>
          );
        })
      )}
      <IncompleteNotice count={incomplete.length} />
    </div>
  );
}
