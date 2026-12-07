import Link from "next/link";
import { getModuleInfo, type OverviewResponse } from "@audit/shared";
import { OUTCOMES } from "@/components/OutcomeBadge";
import { toOutcome } from "./format";

/** Module x project grid. Columns are only the modules that appear in the data. */
export function ModuleMatrix({ rows }: { rows: OverviewResponse["moduleMatrix"] }) {
  const moduleIds = [...new Set(rows.flatMap((r) => r.cells.map((c) => c.moduleId)))].sort();
  if (rows.length === 0 || moduleIds.length === 0) {
    return <p className="text-sm text-slate-700">No module results yet. Run an audit to fill this grid.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] border-collapse text-left text-sm">
        <caption className="sr-only">Module status per project, from each project&apos;s latest audit</caption>
        <thead>
          <tr>
            <th scope="col" className="p-2 font-medium">Project</th>
            {moduleIds.map((id) => (
              <th key={id} scope="col" className="p-2 text-xs font-medium">
                {getModuleInfo(id)?.name ?? `Module ${id}`}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.projectId} className="border-t border-slate-200">
              <th scope="row" className="p-2 font-medium">
                <Link href={`/projects/${encodeURIComponent(r.projectId)}`} className="text-overview-blue-700 underline">
                  {r.projectName}
                </Link>
              </th>
              {moduleIds.map((id) => {
                const cell = r.cells.find((c) => c.moduleId === id);
                if (!cell) {
                  // Module not part of this project's audit: say so, do not leave a blank that reads as "fine".
                  return (
                    <td key={id} className="p-2 text-xs text-slate-600">
                      Not in audit
                    </td>
                  );
                }
                const o = toOutcome(cell.outcome);
                const def = OUTCOMES[o];
                return (
                  <td key={id} className="p-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${def.box}`}
                      data-outcome={o}
                    >
                      {def.icon}
                      {def.label}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
