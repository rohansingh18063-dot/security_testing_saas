"use client";

import { scrubText } from "@audit/shared";
import { ErrorNotice } from "../../projects/ErrorNotice";
import { SeverityChip } from "../deps/SeverityChip";
import { severityOrder } from "../deps/format";
import { useAuditFindings } from "@/lib/security-api";

/**
 * Findings of one module for one audit (read through the existing findings endpoint).
 * Titles and paths are repo-derived text: scrubbed and rendered as text. These findings are
 * static heuristics, so the table says so. An empty list is worded "no issues found in
 * assessed scope", never "secure".
 */
export function ModuleFindings({
  auditId,
  moduleId,
  caption,
  emptyText,
}: {
  auditId: string;
  moduleId: string;
  caption: string;
  emptyText: string;
}) {
  const q = useAuditFindings(auditId, moduleId);
  if (q.isPending) {
    return <div role="status" aria-label="Loading findings" className="h-20 animate-pulse rounded-xl bg-security-rose-50" />;
  }
  if (q.error) return <ErrorNotice title="Could not load findings" error={q.error} onRetry={() => void q.refetch()} />;

  const rows = [...q.data.findings].sort(
    (a, b) => severityOrder(a.severity) - severityOrder(b.severity) || (a.filePath ?? "").localeCompare(b.filePath ?? ""),
  );
  if (rows.length === 0) {
    return <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">{emptyText}</p>;
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-security-rose-200">
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-security-rose-50 text-security-rose-900">
          <tr>
            <th scope="col" className="px-4 py-3 font-semibold">Severity</th>
            <th scope="col" className="px-4 py-3 font-semibold">Finding</th>
            <th scope="col" className="px-4 py-3 font-semibold">File and line</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map((f) => (
            <tr key={f.id}>
              <td className="px-4 py-3"><SeverityChip severity={f.severity} /></td>
              <td className="px-4 py-3">
                <p className="font-medium">{scrubText(f.title)}</p>
                <p className="font-mono text-xs text-slate-600">{scrubText(f.ruleId)}</p>
              </td>
              <td className="break-all px-4 py-3 font-mono text-xs">
                {f.filePath ? `${f.filePath}${f.line !== null ? `:${f.line}` : ""}` : "Unknown file"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
