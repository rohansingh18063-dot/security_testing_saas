// Chart colours for severity. Each is a mid-to-dark hue chosen to stay apart
// from its neighbours and to keep 3:1 contrast against white (as far as checked
// by eye; not run through the dataviz validator, see
// docs/integration/b4-web-overview-coverage.md). Colour is never the only
// signal: every mark also carries a text label, and confidence is encoded by
// fill pattern, not hue.

export const SEVERITY_ORDER = ["critical", "high", "medium", "low", "info"] as const;

export const SEVERITY_COLOR: Record<string, string> = {
  critical: "#9F1239",
  high: "#C2410C",
  medium: "#A16207",
  low: "#0369A1",
  info: "#475569",
};

export const FALLBACK_COLOR = "#64748B";

export const CONFIDENCE_ORDER = ["confirmed", "likely", "potential"] as const;
export type ConfidenceKey = (typeof CONFIDENCE_ORDER)[number];

export const CONFIDENCE_LABEL: Record<ConfidenceKey, string> = {
  confirmed: "Confirmed",
  likely: "Likely",
  potential: "Potential",
};

/** Series colour for the trend line (module blue, matches the Overview theme). */
export const TREND_COLOR = "#1D4ED8";

export function severityColor(severity: string): string {
  return SEVERITY_COLOR[severity] ?? FALLBACK_COLOR;
}

/** Sort severities critical first; unknown values go last, alphabetically. */
export function sortSeverities<T extends { severity: string }>(rows: readonly T[]): T[] {
  const rank = (s: string) => {
    const i = (SEVERITY_ORDER as readonly string[]).indexOf(s);
    return i === -1 ? SEVERITY_ORDER.length : i;
  };
  return [...rows].sort((a, b) => rank(a.severity) - rank(b.severity) || a.severity.localeCompare(b.severity));
}
