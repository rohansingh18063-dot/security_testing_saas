// View helpers for 5b results (LiveMeasurement, LivePage). Pure. Missing numbers print "Not measured", never 0.
// Page paths come from the scanned site (hostile text): they are only ever rendered as plain text by React.

import { formatCls, formatMs, formatRate, formatRps, formatScore } from "./format";
import type { LiveMeasurement, LiveMetric, LivePage } from "./types";

// Exhaustive over the shared LiveMetric list: a metric added in 5b is a type error here until it has a label.
export const METRIC_LABEL: Record<LiveMetric, string> = {
  performance_score: "Performance score",
  accessibility_score: "Accessibility score",
  best_practices_score: "Best practices score",
  seo_score: "SEO score",
  fcp_ms: "First content shown (FCP)",
  lcp_ms: "Largest content shown (LCP)",
  tbt_ms: "Total blocking time",
  cls: "Layout shift (CLS)",
  speed_index_ms: "Speed index",
  ttfb_ms: "Time to first byte",
  http_req_duration_p50_ms: "Typical response (p50)",
  http_req_duration_p95_ms: "Slow responses (p95)",
  http_req_duration_p99_ms: "Slowest responses (p99)",
  http_req_failed_rate: "Failed requests",
  requests_per_second: "Speed reached",
};

/** Metrics that belong to the load test (shown from the load block, not as page-speed numbers). */
const LOAD_METRICS: ReadonlySet<string> = new Set([
  "http_req_duration_p50_ms",
  "http_req_duration_p95_ms",
  "http_req_duration_p99_ms",
  "http_req_failed_rate",
  "requests_per_second",
]);

export const isPageSpeedMetric = (metric: string): boolean => !LOAD_METRICS.has(metric);

export function metricLabel(metric: string): string {
  return (METRIC_LABEL as Record<string, string | undefined>)[metric] ?? "Other metric";
}

/** Format by the unit the API sent. Unknown units print Not measured rather than a guess. */
export function formatMetric(m: Pick<LiveMeasurement, "metric" | "value" | "unit">): string {
  switch (m.unit) {
    case "ms":
      return formatMs(m.value);
    case "score":
      return formatScore(m.value);
    case "ratio":
      return m.metric === "cls" ? formatCls(m.value) : formatRate(m.value);
    case "rps":
      return formatRps(m.value);
    default:
      return "Not measured";
  }
}

export interface PageMetricRows {
  /** null = the whole run, no page path recorded. */
  pagePath: string | null;
  rows: { metric: string; label: string; value: string }[];
}

const ORDER = Object.keys(METRIC_LABEL);

/** Group measurements by page (first-seen order of pages), metrics in the contract's order. */
export function groupMeasurementsByPage(
  items: readonly LiveMeasurement[],
  include: (metric: string) => boolean = () => true,
): PageMetricRows[] {
  const pages = new Map<string, PageMetricRows>();
  for (const m of items) {
    if (!include(m.metric)) continue;
    const key = m.pagePath ?? "";
    let g = pages.get(key);
    if (!g) {
      g = { pagePath: m.pagePath ?? null, rows: [] };
      pages.set(key, g);
    }
    g.rows.push({ metric: m.metric, label: metricLabel(m.metric), value: formatMetric(m) });
  }
  const out = [...pages.values()];
  for (const g of out) g.rows.sort((a, b) => ORDER.indexOf(a.metric) - ORDER.indexOf(b.metric));
  return out;
}

export interface A11yTotals {
  pagesListed: number;
  /** Pages axe actually ran on (axeViolations is not null). */
  pagesChecked: number;
  /** Pages where axe did not run: shown as "not checked", never as clean. */
  pagesNotChecked: number;
  pagesWithViolations: number;
  violations: number;
  nodesAffected: number;
}

export function a11yTotals(pages: readonly LivePage[]): A11yTotals {
  let pagesChecked = 0;
  let pagesWithViolations = 0;
  let violations = 0;
  let nodesAffected = 0;
  for (const p of pages) {
    if (p.axeViolations === null || p.axeViolations === undefined) continue;
    pagesChecked += 1;
    if (p.axeViolations > 0) pagesWithViolations += 1;
    violations += p.axeViolations;
    nodesAffected += p.axeNodesAffected ?? 0;
  }
  return { pagesListed: pages.length, pagesChecked, pagesNotChecked: pages.length - pagesChecked, pagesWithViolations, violations, nodesAffected };
}

/** Pages with the most violations first; pages axe skipped last. */
export function sortPagesForA11y(pages: readonly LivePage[]): LivePage[] {
  const score = (p: LivePage) => (p.axeViolations === null || p.axeViolations === undefined ? -1 : p.axeViolations);
  return [...pages].sort((a, b) => score(b) - score(a) || a.pagePath.localeCompare(b.pagePath));
}
