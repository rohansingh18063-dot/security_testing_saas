import type { FindingSummaryDto } from "@audit/shared";
import Link from "next/link";
import { SeverityChip } from "@/components/security/deps/SeverityChip";
import { groupFindingsByModule } from "./history-helpers";

/** One compare list (new, resolved or regressed) with a plain-language explanation. Text only. */
export default function CompareList({
  id,
  title,
  explanation,
  emptyText,
  findings,
  truncated,
}: {
  id: string;
  title: string;
  explanation: string;
  emptyText: string;
  findings: readonly FindingSummaryDto[];
  /** True when the server capped this list (it caps each list at 500 items). */
  truncated: boolean;
}) {
  const groups = groupFindingsByModule(findings);
  return (
    <section aria-labelledby={id} className="space-y-2 rounded-xl border border-audits-violet-200 bg-white p-4">
      <h2 id={id} className="font-heading text-lg font-semibold">
        {title} <span className="text-slate-600">({findings.length}{truncated ? "+" : ""})</span>
      </h2>
      <p className="text-sm text-slate-700">{explanation}</p>
      {findings.length === 0 ? (
        <p className="text-sm text-slate-600">{emptyText}</p>
      ) : (
        groups.map((g) => (
          <div key={g.moduleId}>
            <h3 className="mt-2 text-sm font-semibold text-audits-violet-900">Module {g.moduleId}</h3>
            <ul className="mt-1 divide-y divide-slate-200">
              {g.findings.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <SeverityChip severity={f.severity} />
                  <Link href={`/findings/${encodeURIComponent(f.id)}`} className="font-medium text-audits-violet-700 underline">
                    {f.title}
                  </Link>
                  <span className="break-all font-mono text-xs text-slate-600">
                    {f.filePath ? `${f.filePath}${f.line ? `:${f.line}` : ""}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
      {truncated ? (
        <p role="note" className="text-xs text-slate-700">
          This list was cut off at the server limit, so more findings exist than are shown.
        </p>
      ) : null}
    </section>
  );
}
