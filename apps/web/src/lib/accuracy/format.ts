// Pure text helpers for the accuracy page. No invented values: a missing number is "not measured", never a default.
import type { AccuracyMeasurement, AccuracyMetric, AccuracyModuleSummary } from "@audit/shared";

export const NOT_MEASURED = "Not measured";

const frac = (v: number): string => v.toFixed(2);

/** "0.72 [0.60-0.82]" or "not computed" when the harness had no cases for this metric. */
export function formatMetric(m: AccuracyMetric | null): string {
  return m ? `${frac(m.value)} [${frac(m.lo)}-${frac(m.hi)}]` : "not computed";
}

/** "2026-12-08" (UTC) from an ISO timestamp; "date not recorded" when unusable. */
export function formatRunDate(iso: string | null): string {
  if (!iso) return "date not recorded";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "date not recorded" : d.toISOString().slice(0, 10);
}

/** "Measured on 102 cases (precision 0.72 [0.60-0.82], recall 0.43 [0.34-0.53])". */
export function measuredOnText(m: AccuracyMeasurement): string {
  const noun = m.nPositive === 1 ? "case" : "cases";
  return `Measured on ${m.nPositive} ${noun} (precision ${formatMetric(m.precision)}, recall ${formatMetric(m.recall)})`;
}

/** What each interval is based on, so a reader can see that precision and recall have different N. */
export function basisText(m: AccuracyMeasurement): string {
  return `Precision is based on ${m.tp + m.fp} reported findings, recall on ${m.tp + m.fn} planted issues. Found ${m.tp}, missed ${m.fn}, false alarms ${m.fp}.`;
}

export function splitLabel(split: string): string {
  return split === "holdout" ? "Held-out cases" : split === "dev" ? "Development cases" : "All cases";
}

export function toolsText(m: AccuracyModuleSummary): string {
  return m.toolVersions.length > 0 ? m.toolVersions.join(", ") : "tool versions not recorded";
}

export function corpusText(m: AccuracyModuleSummary): string {
  return m.corpusVersion ? `corpus ${m.corpusVersion}` : "corpus version not recorded";
}

export function measuredCount(modules: readonly AccuracyModuleSummary[]): number {
  return modules.filter((m) => m.status === "measured").length;
}
