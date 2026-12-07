// Pure display helpers for the Reports pages (no React; unit-tested).

export type ReportFormatId = "html" | "json" | "csv";

export const FORMAT_CHOICES: readonly { id: ReportFormatId; label: string; hint: string }[] = [
  { id: "html", label: "HTML", hint: "A readable page you can open in any browser or print." },
  { id: "json", label: "JSON", hint: "Complete data for tools and scripts." },
  { id: "csv", label: "CSV", hint: "One row per finding, for spreadsheets." },
];

/** Audit statuses a report can be generated from (finished with a result). */
export const REPORTABLE_STATUSES: readonly string[] = ["completed", "completed_partial"];

export function isReportableStatus(status: string): boolean {
  return REPORTABLE_STATUSES.includes(status);
}

export function formatLabel(format: string): string {
  return format === "html" ? "HTML" : format === "json" ? "JSON" : format === "csv" ? "CSV" : "Unknown";
}

export type ExpiryState = { kind: "active"; daysLeft: number } | { kind: "expired" } | { kind: "unknown" };

/** Whole days until expiry (rounded up); unparsable date -> unknown. `now` is injectable. */
export function expiryState(expiresAt: string, now: number = Date.now()): ExpiryState {
  const t = new Date(expiresAt).getTime();
  if (Number.isNaN(t)) return { kind: "unknown" };
  if (t <= now) return { kind: "expired" };
  return { kind: "active", daysLeft: Math.ceil((t - now) / 86_400_000) };
}

export function expiryText(state: ExpiryState): string {
  if (state.kind === "expired") return "Expired";
  if (state.kind === "unknown") return "Expiry unknown";
  return state.daysLeft === 1 ? "Expires in 1 day" : `Expires in ${state.daysLeft} days`;
}

/** 0..1 coverage as a whole percent; invalid -> "unknown". */
export function coveragePercent(coverage: number | null | undefined): string {
  if (typeof coverage !== "number" || !Number.isFinite(coverage)) return "unknown";
  return `${Math.round(Math.min(1, Math.max(0, coverage)) * 100)}%`;
}

export function readinessText(readiness: string | null | undefined): string {
  switch (readiness) {
    case "not_ready":
      return "Not ready: at least one mandatory check failed or was not assessed.";
    case "conditionally_ready":
      return "Conditionally ready: review the open items and the modules not assessed.";
    case "ready_assessed_scope":
      return "No blocking issues found in the assessed scope. Anything not assessed is not covered.";
    default:
      return "Readiness not available.";
  }
}

/** Score text; a null score or a low-coverage module never shows as a number. */
export function scoreText(score: number | null, displayed: "score" | "insufficient_coverage" = "score"): string {
  if (displayed === "insufficient_coverage" || score === null || !Number.isFinite(score)) return "Not enough coverage to score";
  return `${Math.round(score)} / 100`;
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

export function severityRank(severity: string): number {
  return SEVERITY_RANK[severity] ?? 9;
}

/** Most severe first, then file path; returns a new array. */
export function sortReportFindings<T extends { severity: string; filePath: string | null }>(findings: readonly T[]): T[] {
  return [...findings].sort(
    (a, b) => severityRank(a.severity) - severityRank(b.severity) || (a.filePath ?? "").localeCompare(b.filePath ?? ""),
  );
}

/** Findings shown in the preview table; the rest is summarised with a count. */
export const PREVIEW_FINDING_LIMIT = 200;

export function limitFindings<T>(findings: readonly T[], limit = PREVIEW_FINDING_LIMIT): { shown: T[]; hidden: number } {
  return { shown: findings.slice(0, limit), hidden: Math.max(0, findings.length - limit) };
}
