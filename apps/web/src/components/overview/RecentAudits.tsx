import Link from "next/link";
import type { AuditSummaryDto } from "@audit/shared";
import { AuditStatusChip } from "@/components/audit/AuditStatusChip";
import { elapsedSeconds, formatElapsed } from "@/components/audit/format-elapsed";
import { shortDate } from "./format";

export function RecentAudits({ audits }: { audits: AuditSummaryDto[] }) {
  return (
    <section aria-labelledby="recent-title" className="space-y-2 rounded-xl border border-overview-blue-200 bg-white p-4">
      <h2 id="recent-title" className="font-heading text-lg font-semibold">
        Recent scans
      </h2>
      {audits.length === 0 ? (
        <p className="text-sm text-slate-700">No audits yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-left text-sm">
            <thead>
              <tr className="text-xs text-slate-600">
                <th scope="col" className="py-1 font-medium">Project</th>
                <th scope="col" className="py-1 font-medium">Status</th>
                <th scope="col" className="py-1 font-medium">Started</th>
                <th scope="col" className="py-1 font-medium">Duration</th>
              </tr>
            </thead>
            <tbody>
              {audits.map((a) => {
                const secs = a.finishedAt ? elapsedSeconds(a.createdAt, a.finishedAt, 0) : null;
                return (
                  <tr key={a.id} className="border-t border-slate-200">
                    <th scope="row" className="py-2 font-medium">
                      <Link href={`/audits/${encodeURIComponent(a.id)}`} className="text-overview-blue-700 underline">
                        {a.projectName}
                      </Link>
                    </th>
                    <td className="py-2">
                      <AuditStatusChip status={a.status} />
                    </td>
                    <td className="py-2">{shortDate(a.createdAt)}</td>
                    <td className="py-2">{secs === null ? "In progress or unknown" : formatElapsed(secs)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
