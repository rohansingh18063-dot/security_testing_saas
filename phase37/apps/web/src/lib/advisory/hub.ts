// One honest line per advisory module for the hub, from the overview. Never "passed": only counts of what a
// person recorded or reviewed.

import { slotSummary } from "./evidence-rules";
import type { AdvisoryOverviewDto } from "./types";

export function cardLine(moduleId: string, o: AdvisoryOverviewDto): { text: string; assessed: boolean } {
  if (moduleId === "14") {
    const total = o.hypotheses.length;
    const reviewed = o.hypotheses.filter((h) => h.reviewStatus !== "unreviewed").length;
    return total === 0
      ? { text: "", assessed: false }
      : { text: `${total} ${total === 1 ? "hypothesis" : "hypotheses"} raised, ${reviewed} reviewed by a person`, assessed: true };
  }
  const { total, current } = slotSummary(o.checklist.filter((s) => s.moduleId === moduleId));
  return current === 0
    ? { text: "", assessed: false }
    : { text: `${current} of ${total} checklist items have current evidence recorded (not verified by us)`, assessed: true };
}
