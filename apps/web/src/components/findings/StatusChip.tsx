import { displayStatus } from "./detail";

// Text is always shown; border style and a small glyph also differ per status so colour is never the only signal.
const STYLE: Record<string, { glyph: string; box: string }> = {
  open: { glyph: "●", box: "border-findings-orange-700 bg-findings-orange-50 text-findings-orange-900" },
  reopened: { glyph: "↺", box: "border-findings-orange-700 bg-findings-orange-100 text-findings-orange-900" },
  acknowledged: { glyph: "✓", box: "border-slate-400 bg-slate-50 text-slate-800" },
  accepted_risk: { glyph: "!", box: "border-dashed border-slate-500 bg-white text-slate-800" },
  false_positive: { glyph: "✕", box: "border-dashed border-slate-400 bg-slate-50 text-slate-700" },
  verified_resolved: { glyph: "✔", box: "border-fixes-emerald-700 bg-fixes-emerald-50 text-fixes-emerald-900" },
};
const UNKNOWN = { glyph: "?", box: "border-dashed border-slate-400 bg-white text-slate-700" };

/** Pass hasEvidence=false for verified_resolved rows with no verification event (list rows do not carry events). */
export function StatusChip({ status, hasEvidence = true }: { status: string; hasEvidence?: boolean }) {
  const style = STYLE[status] ?? UNKNOWN;
  const box = status === "verified_resolved" && !hasEvidence ? STYLE.accepted_risk!.box : style.box;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${box}`}>
      <span aria-hidden="true">{style.glyph}</span>
      <span>{displayStatus(status, hasEvidence)}</span>
    </span>
  );
}
