import { OUTCOMES, OutcomeBadge, type Outcome } from "@/components/OutcomeBadge";

const ORDER: Outcome[] = ["passed", "failed", "not_assessed", "not_applicable", "error"];

const MEANING: Record<Outcome, string> = {
  passed: "Checked, no issues found in the assessed scope",
  failed: "Checked, and issues were found",
  not_assessed: "Not checked, so nothing can be said about it",
  not_applicable: "Does not apply to this project",
  error: "The check broke before it finished",
};

/** The five outcome states, always distinct (icon, label and border style). */
export function OutcomeLegend() {
  return (
    <ul aria-label="Outcome legend" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
      {ORDER.map((o) => (
        <li key={o} className="space-y-1 rounded-lg border border-slate-200 p-2">
          <OutcomeBadge outcome={o} />
          <p className="text-xs text-slate-700">{MEANING[o]}</p>
        </li>
      ))}
    </ul>
  );
}

export { OUTCOMES };
