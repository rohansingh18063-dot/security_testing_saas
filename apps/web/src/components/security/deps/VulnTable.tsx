import type { VulnItemDto } from "@audit/shared";
import { severityOrder } from "./format";
import { SeverityChip } from "./SeverityChip";

/**
 * Known problems in the assessed packages. Everything from data renders as plain text;
 * advisory ids are never turned into links.
 */
export function VulnTable({ items, total }: { items: readonly VulnItemDto[]; total: number }) {
  const rows = [...items].sort(
    (a, b) =>
      severityOrder(a.severity) - severityOrder(b.severity) ||
      (b.cvssScore ?? -1) - (a.cvssScore ?? -1) ||
      a.name.localeCompare(b.name),
  );
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border border-security-rose-200">
        <table className="w-full min-w-[820px] text-left text-sm">
          <caption className="sr-only">Known vulnerabilities in the assessed packages</caption>
          <thead className="bg-security-rose-50 text-security-rose-900">
            <tr>
              <th scope="col" className="px-4 py-3 font-semibold">Severity</th>
              <th scope="col" className="px-4 py-3 font-semibold">Package</th>
              <th scope="col" className="px-4 py-3 font-semibold">Advisory</th>
              <th scope="col" className="px-4 py-3 font-semibold">Fixed in</th>
              <th scope="col" className="px-4 py-3 font-semibold">File</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.map((v) => (
              <tr key={v.id}>
                <td className="px-4 py-3"><SeverityChip severity={v.severity} /></td>
                <td className="px-4 py-3">
                  <p className="font-mono text-xs">{v.name}@{v.installedVersion}</p>
                  <p className="text-xs text-slate-600">{v.ecosystem}</p>
                </td>
                <td className="px-4 py-3">
                  <p className="font-mono text-xs">{v.advisoryId}</p>
                  <p className="text-xs text-slate-700">{v.title}</p>
                  {v.cvssScore !== null ? <p className="text-xs text-slate-600">CVSS score {v.cvssScore}</p> : null}
                </td>
                <td className="px-4 py-3 font-mono text-xs">{v.fixedVersion ?? "No fix published"}</td>
                <td className="px-4 py-3 font-mono text-xs">{v.file ?? "Unknown file"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > items.length ? (
        <p className="text-xs text-slate-600">
          Showing the {items.length} most severe of {total} known problems. The SBOM and the audit hold the full list.
        </p>
      ) : null}
    </div>
  );
}
