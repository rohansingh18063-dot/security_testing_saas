import Link from "next/link";
import type { OverviewResponse } from "@audit/shared";
import { fixLinkForReason, pct } from "./format";

/** Coverage health summary and "Top unassessed reasons" with links to the fix where one exists. */
export function CoverageHealth({ health }: { health: OverviewResponse["coverageHealth"] }) {
  return (
    <section aria-labelledby="health-title" className="space-y-3 rounded-xl border border-overview-blue-200 bg-white p-4">
      <h2 id="health-title" className="font-heading text-lg font-semibold">
        Coverage health
      </h2>
      {health.auditsTotal === 0 ? (
        <p className="text-sm text-slate-700">No audits yet, so there is no coverage to report.</p>
      ) : (
        <>
          <p className="text-sm">
            <span className="text-2xl font-semibold">{pct(health.auditsPartial / health.auditsTotal)}</span> of audits (
            {health.auditsPartial} of {health.auditsTotal}) had at least one mandatory check that was not assessed.
          </p>
          <div>
            <h3 className="text-sm font-semibold">Top unassessed reasons</h3>
            {health.topReasons.length === 0 ? (
              <p className="text-sm text-slate-700">No unassessed checks in the audits run so far.</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {health.topReasons.map((r) => {
                  const fix = fixLinkForReason(r.reasonCode);
                  return (
                    <li key={r.reasonCode} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <span>
                        {r.reason} <span className="text-slate-600">({r.count})</span>
                      </span>
                      {fix ? (
                        <Link href={fix.href} className="min-h-[44px] content-center font-medium text-overview-blue-700 underline">
                          {fix.label}
                        </Link>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
