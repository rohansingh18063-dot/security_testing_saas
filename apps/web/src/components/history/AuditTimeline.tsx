import type { AuditSummaryDto } from "@audit/shared";
import Link from "next/link";
import { AuditStatusChip } from "@/components/audit/AuditStatusChip";
import { formatDateTime } from "@/components/projects/format";
import { coverageChips, previousComparable, type CoverageChip, type ProjectTimeline } from "./history-helpers";

const CHIP_STYLE: Record<CoverageChip["kind"], string> = {
  assessed: "border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900",
  not_assessed: "border-dashed border-slate-400 bg-white text-slate-800",
  error: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900",
  other: "border-slate-200 bg-slate-50 text-slate-700",
};

function CoverageChips({ audit }: { audit: AuditSummaryDto }) {
  const chips = coverageChips(audit);
  if (chips.length === 0) return <span className="text-xs text-slate-600">No module results yet</span>;
  return (
    <ul aria-label="Coverage summary" className="flex flex-wrap gap-1">
      {chips.map((c) => (
        <li key={c.key} className={`rounded-full border px-2 py-0.5 text-xs font-medium ${CHIP_STYLE[c.kind]}`}>
          {c.label}: {c.count}
        </li>
      ))}
    </ul>
  );
}

/**
 * Timeline grouped by project. `allAudits` is the unfiltered list, so "Compare with previous" can
 * find the earlier audit even when a filter hides it.
 */
export default function AuditTimeline({ groups, allAudits }: { groups: ProjectTimeline[]; allAudits: readonly AuditSummaryDto[] }) {
  return (
    <div className="space-y-6">
      {groups.map((g) => (
        <section key={g.projectId} aria-labelledby={`tl-${g.projectId}`} className="space-y-2">
          <h2 id={`tl-${g.projectId}`} className="font-heading text-lg font-semibold">
            <Link href={`/projects/${encodeURIComponent(g.projectId)}`} className="text-audits-violet-700 underline">
              {g.projectName}
            </Link>
            <span className="ml-2 text-sm font-normal text-slate-600">
              {g.audits.length} audit{g.audits.length === 1 ? "" : "s"}
            </span>
          </h2>
          <ol className="space-y-2 border-l-2 border-audits-violet-200 pl-4">
            {g.audits.map((a) => {
              const prev = previousComparable(a, allAudits);
              const canCompare = prev !== null && (a.status === "completed" || a.status === "completed_partial");
              return (
                <li key={a.id} className="rounded-xl border border-audits-violet-200 bg-white p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/audits/${a.id}`} className="font-medium text-audits-violet-700 underline">
                      {formatDateTime(a.createdAt)}
                    </Link>
                    <AuditStatusChip status={a.status} />
                    <span className="text-sm capitalize text-slate-700">{a.profile} profile</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <CoverageChips audit={a} />
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                      <span className="text-slate-600">{a.finishedAt ? `Finished ${formatDateTime(a.finishedAt)}` : "Not finished"}</span>
                      {canCompare && prev ? (
                        <Link
                          href={`/history/compare?base=${encodeURIComponent(prev.id)}&head=${encodeURIComponent(a.id)}`}
                          className="inline-flex min-h-[44px] items-center font-medium text-audits-violet-700 underline"
                        >
                          Compare with previous
                        </Link>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
