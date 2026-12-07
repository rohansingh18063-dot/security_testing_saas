import { formatMicros, percentUsed } from "@/lib/ai/money";
import type { AiUsageDto } from "@/lib/ai/types";
import { formatDateTime } from "@/components/projects/format";

const PURPOSE_TEXT: Readonly<Record<string, string>> = {
  triage: "Triage suggestions",
  explain: "Explanations",
  correlate: "Related findings",
  narrative: "Audit summaries",
  module_assist: "Module help",
  patch: "Suggested patches",
};

/** Real usage numbers from the API; an empty period says so instead of showing zeros as success. */
export function UsageSummary({ usage }: { usage: AiUsageDto }) {
  const pct = percentUsed(usage.costMicros, usage.budgetMicros);
  if (usage.callCount === 0 && usage.blockedCount === 0) {
    return (
      <p className="text-sm text-slate-800">
        No AI calls were made between {formatDateTime(usage.periodStart)} and {formatDateTime(usage.periodEnd)}.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">
        Period {formatDateTime(usage.periodStart)} to {formatDateTime(usage.periodEnd)}
      </p>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="AI calls" value={String(usage.callCount)} note={`${usage.cachedCount} answered from the saved cache`} />
        <Tile label="Refused calls" value={String(usage.blockedCount)} note="Stopped by your policy, a budget or redaction" />
        <Tile label="Tokens used" value={(usage.inputTokens + usage.outputTokens).toLocaleString("en-US")} note={`${usage.inputTokens.toLocaleString("en-US")} in, ${usage.outputTokens.toLocaleString("en-US")} out`} />
        <Tile label="Cost this period" value={formatMicros(usage.costMicros)} note={pct === null ? "No monthly budget set" : `${pct}% of ${formatMicros(usage.budgetMicros)}`} />
      </dl>
      {pct !== null ? (
        <div role="progressbar" aria-label="Share of monthly AI budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-3 overflow-hidden rounded-full bg-settings-cyan-100">
          <div className="h-full bg-settings-cyan-700" style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      {usage.byPurpose.length > 0 ? (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">AI usage by purpose</caption>
          <thead>
            <tr className="border-b border-slate-200">
              <th scope="col" className="py-2 pr-4 font-medium">Purpose</th>
              <th scope="col" className="py-2 pr-4 font-medium">Calls</th>
              <th scope="col" className="py-2 font-medium">Cost</th>
            </tr>
          </thead>
          <tbody>
            {usage.byPurpose.map((p) => (
              <tr key={p.purpose} className="border-b border-slate-100">
                <td className="py-2 pr-4">{PURPOSE_TEXT[p.purpose] ?? "Other"}</td>
                <td className="py-2 pr-4">{p.calls}</td>
                <td className="py-2">{formatMicros(p.costMicros)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-xl border border-settings-cyan-200 bg-settings-cyan-50 p-3">
      <dt className="text-xs font-medium text-settings-cyan-900">{label}</dt>
      <dd className="text-xl font-semibold text-settings-cyan-900">{value}</dd>
      <p className="text-xs text-slate-700">{note}</p>
    </div>
  );
}
