// Pure display helpers for the plan preview (no React).

import type { Outcome } from "@/components/OutcomeBadge";

/** Plain duration for a rough estimate, e.g. 45 -> "under 1 minute", 400 -> "about 7 minutes". */
export function formatEstimate(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "no analysis time";
  if (seconds < 60) return "under 1 minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return rest === 0 ? `about ${h}` : `about ${h} ${rest} min`;
}

/**
 * Outcome the module will be recorded with when it does not run. "Not selected" modules are not
 * recorded at all, so they have no outcome (null). Anything unknown is treated as Not assessed,
 * never as passed.
 */
export function outcomeForReason(reasonCode: string): Outcome | null {
  if (reasonCode === "not_selected") return null;
  if (reasonCode === "stack_not_applicable") return "not_applicable";
  return "not_assessed";
}
