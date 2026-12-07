import type { FindingSummaryDto } from "@audit/shared";
import Link from "next/link";
import { SeverityChip } from "@/components/security/deps/SeverityChip";
import { formatDateTime } from "@/components/projects/format";
import { StatusChip } from "./StatusChip";
import { locationText, moduleName } from "./labels";

/** Findings table. Every string from the API renders as text. Row selection is controlled by the page. */
export function FindingsTable({
  findings,
  selected,
  onToggle,
  onToggleAll,
}: {
  findings: readonly FindingSummaryDto[];
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onToggleAll: (checked: boolean) => void;
}) {
  const allChecked = findings.length > 0 && findings.every((f) => selected.has(f.id));
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full min-w-[56rem] text-left text-sm">
        <caption className="sr-only">Findings across all projects</caption>
        <thead className="bg-findings-orange-50 text-findings-orange-900">
          <tr>
            <th scope="col" className="w-12 px-3 py-2">
              <input
                type="checkbox"
                aria-label="Select all findings on this page"
                checked={allChecked}
                onChange={(e) => onToggleAll(e.target.checked)}
                className="h-5 w-5"
              />
            </th>
            <th scope="col" className="px-3 py-2">Severity</th>
            <th scope="col" className="px-3 py-2">Finding</th>
            <th scope="col" className="px-3 py-2">Module</th>
            <th scope="col" className="px-3 py-2">Status</th>
            <th scope="col" className="px-3 py-2">Location</th>
            <th scope="col" className="px-3 py-2">Last detected</th>
            <th scope="col" className="px-3 py-2">Standards</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {findings.map((f) => (
            <tr key={f.id} className="align-top">
              <td className="px-3 py-2">
                <input
                  type="checkbox"
                  aria-label={`Select finding ${f.title}`}
                  checked={selected.has(f.id)}
                  onChange={() => onToggle(f.id)}
                  className="h-5 w-5"
                />
              </td>
              <td className="px-3 py-2"><SeverityChip severity={f.severity} /></td>
              <td className="max-w-xs px-3 py-2">
                <Link href={`/findings/${encodeURIComponent(f.id)}`} className="font-medium text-findings-orange-700 underline-offset-2 hover:underline">
                  {f.title}
                </Link>
                <div className="text-xs text-slate-600">{f.projectName}</div>
              </td>
              <td className="px-3 py-2">{moduleName(f.moduleId)}</td>
              <td className="px-3 py-2">
                {/* List rows carry no events, so the evidence is only known on the detail page; the API only sets verified_resolved with evidence. */}
                <StatusChip status={f.status} />
              </td>
              <td className="px-3 py-2 break-all font-mono text-xs">{locationText(f.filePath, f.line)}</td>
              <td className="whitespace-nowrap px-3 py-2">{formatDateTime(f.lastDetectedAt)}</td>
              <td className="px-3 py-2">
                {f.standards?.owaspTop10?.length ? (
                  <ul className="flex flex-wrap gap-1">
                    {f.standards.owaspTop10.map((s) => (
                      <li key={s} className="rounded-md border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-xs">{s}</li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-xs text-slate-500">None mapped</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
