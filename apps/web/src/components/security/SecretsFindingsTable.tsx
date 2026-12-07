import { scrubText, type FindingDto } from "@audit/shared";
import type { ReactElement } from "react";
import { OutcomeBadge } from "../OutcomeBadge";
import { MaskedValue } from "./MaskedValue";

const icon = (children: ReactElement) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

// Icon shape + text + border style differ per level so colour is never the only signal.
const SEVERITY: Record<string, { label: string; box: string; icon: ReactElement; rank: number }> = {
  critical: { label: "Critical", box: "border-security-rose-700 bg-security-rose-100 text-security-rose-900", icon: icon(<path d="M12 3l10 18H2L12 3zM12 10v5M12 18h.01" />), rank: 0 },
  high: { label: "High", box: "border-security-rose-200 bg-security-rose-50 text-security-rose-900", icon: icon(<path d="M12 5v14M6 11l6-6 6 6" />), rank: 1 },
  medium: { label: "Medium", box: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900", icon: icon(<path d="M5 12h14" />), rank: 2 },
  low: { label: "Low", box: "border-slate-300 bg-slate-50 text-slate-800", icon: icon(<path d="M12 5v14M6 13l6 6 6-6" />), rank: 3 },
  info: { label: "Info", box: "border-dashed border-overview-blue-200 bg-overview-blue-50 text-overview-blue-900", icon: icon(<><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>), rank: 4 },
};

function SeverityChip({ severity }: { severity: string }) {
  const def = SEVERITY[severity] ?? SEVERITY.info!;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${def.box}`}>
      {def.icon}
      <span>{SEVERITY[severity] ? def.label : "Unknown"}</span>
    </span>
  );
}

/** Findings of the Secrets module. Evidence is only ever shown through MaskedValue. */
export function SecretsFindingsTable({ findings }: { findings: readonly FindingDto[] }) {
  const rows = [...findings].sort(
    (a, b) => (SEVERITY[a.severity]?.rank ?? 9) - (SEVERITY[b.severity]?.rank ?? 9) || (a.filePath ?? "").localeCompare(b.filePath ?? ""),
  );
  return (
    <div className="overflow-x-auto rounded-xl border border-security-rose-200">
      <table className="w-full min-w-[820px] text-left text-sm">
        <caption className="sr-only">Hard-coded secrets found in the assessed files. Values are hidden.</caption>
        <thead className="bg-security-rose-50 text-security-rose-900">
          <tr>
            <th scope="col" className="px-4 py-3 font-semibold">Severity</th>
            <th scope="col" className="px-4 py-3 font-semibold">Rule</th>
            <th scope="col" className="px-4 py-3 font-semibold">File and line</th>
            <th scope="col" className="px-4 py-3 font-semibold">Value</th>
            <th scope="col" className="px-4 py-3 font-semibold">In git history</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {rows.map((f) => (
            <tr key={f.id}>
              <td className="px-4 py-3"><SeverityChip severity={f.severity} /></td>
              <td className="px-4 py-3">
                {/* scrubText: defence in depth, in case a value ever slipped into a title. */}
                <p className="font-medium">{scrubText(f.title)}</p>
                <p className="font-mono text-xs text-slate-600">{scrubText(f.ruleId)}</p>
              </td>
              <td className="px-4 py-3 font-mono text-xs">
                {f.filePath ? `${f.filePath}${f.line !== null ? `:${f.line}` : ""}` : "Unknown file"}
              </td>
              <td className="px-4 py-3"><MaskedValue value={f.evidenceMasked} /></td>
              <td className="px-4 py-3">
                <OutcomeBadge outcome="not_assessed" reason="no_git_history_in_upload" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
