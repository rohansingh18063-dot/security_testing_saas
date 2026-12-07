import type { ScoreSummaryDto } from "@audit/shared";
import { READINESS_LABEL, READINESS_NOTE, pct } from "./format";

// Icon + border style per verdict so colour is never the only signal.
const STYLE = {
  not_ready: { box: "border-security-rose-200 bg-security-rose-50 text-security-rose-900", icon: "✕" },
  conditionally_ready: {
    box: "border-performance-amber-200 bg-performance-amber-50 text-performance-amber-900",
    icon: "!",
  },
  ready_assessed_scope: { box: "border-fixes-emerald-200 bg-fixes-emerald-50 text-fixes-emerald-900", icon: "✓" },
} as const;

/** Production-readiness verdict: a qualified statement, not a number. */
export function ReadinessCard({ scores }: { scores: ScoreSummaryDto | null }) {
  if (!scores) {
    return (
      <section aria-labelledby="readiness-title" className="space-y-1 rounded-xl border border-dashed border-slate-300 p-4">
        <h2 id="readiness-title" className="font-heading text-lg font-semibold">
          Production readiness
        </h2>
        <p className="text-sm text-slate-700">No verdict yet. Run an audit to get one.</p>
      </section>
    );
  }
  const s = STYLE[scores.readiness];
  return (
    <section aria-labelledby="readiness-title" className={`space-y-1 rounded-xl border p-4 ${s.box}`}>
      <h2 id="readiness-title" className="font-heading text-lg font-semibold">
        Production readiness
      </h2>
      <p className="text-xl font-semibold">
        <span aria-hidden="true">{s.icon} </span>
        {READINESS_LABEL[scores.readiness]}
      </p>
      <p className="text-sm">{READINESS_NOTE[scores.readiness]}</p>
      <p className="text-xs">
        Based on {pct(scores.overall.coverage)} of planned checks assessed.
        {scores.overall.partial ? " Some mandatory checks were not assessed." : ""}
      </p>
    </section>
  );
}
