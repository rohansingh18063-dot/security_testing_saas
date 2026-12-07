import type { LiveCaps, LiveLoadResult, LiveMeasurement, NormalizedFinding } from '@audit/shared';
import { LOAD_LIMITS } from '@audit/shared';
import { num } from '../text.js';

/**
 * Pure parser for the k6 summary written by k6/script.js `handleSummary` (the documented handleSummary `data` object
 * serialised as JSON):
 *   data.metrics.http_reqs.values { count, rate }
 *   data.metrics.http_req_duration.values { med, "p(95)", "p(99)", ... }   (p99 needs summaryTrendStats, set in script.js)
 *   data.metrics.http_req_failed.values { rate }
 *   data.metrics.vus_max.values { max }
 *   data.state.testRunDurationMs
 * TODO(pin on first install): confirm against the pinned k6 version; fixtures/k6-summary-sample.json is
 * hand-written from the documented shape, not captured output.
 *
 * Everything here is MEASURED against the target during this run, from the runner's network position. It is not a
 * capacity forecast: the UI says so, and nothing is extrapolated.
 */

export const K6_SCANNER = 'k6';

export interface ParsedK6 {
  ok: boolean;
  reasonCode?: 'not_json' | 'no_requests';
  load: LiveLoadResult | null;
  measurements: LiveMeasurement[];
  findings: NormalizedFinding[];
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const values = (metrics: Rec, name: string): Rec => {
  const m = metrics[name];
  return isRec(m) && isRec(m.values) ? m.values : {};
};

/**
 * @param caps  the caps from the lease; copied into the result and used to clamp absurd numbers from a tampered file
 * @param aborted  the runner saw k6 stop on its own abort threshold (exit code 99 AND error rate over the limit)
 */
export function parseK6Summary(raw: string | unknown, caps: LiveCaps, toolVersion: string, aborted: boolean): ParsedK6 {
  let doc: unknown = raw;
  if (typeof raw === 'string') {
    try {
      doc = JSON.parse(raw);
    } catch {
      return { ok: false, reasonCode: 'not_json', load: null, measurements: [], findings: [] };
    }
  }
  if (!isRec(doc) || !isRec(doc.metrics)) return { ok: false, reasonCode: 'not_json', load: null, measurements: [], findings: [] };

  const reqs = values(doc.metrics, 'http_reqs');
  const dur = values(doc.metrics, 'http_req_duration');
  const failed = values(doc.metrics, 'http_req_failed');
  const vus = values(doc.metrics, 'vus_max');
  const count = num(reqs.count);
  if (count === null || count <= 0) return { ok: false, reasonCode: 'no_requests', load: null, measurements: [], findings: [] };

  const state = isRec(doc.state) ? doc.state : {};
  const durationSeconds = Math.max((num(state.testRunDurationMs) ?? 0) / 1000, 0);
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  const errorRate = clamp(num(failed.rate) ?? 0, 1);
  const rps = clamp(num(reqs.rate) ?? (durationSeconds > 0 ? count / durationSeconds : 0), 100_000);
  const p50 = num(dur.med);
  const p95 = num(dur['p(95)']);
  const p99 = num(dur['p(99)']);

  const load: LiveLoadResult = {
    vusMax: Math.trunc(clamp(num(vus.max) ?? 0, caps.maxConcurrentUsers)),
    durationSeconds: round(clamp(durationSeconds, caps.maxDurationSeconds + 60)),
    requestsTotal: Math.trunc(clamp(count, caps.maxTotalRequests * 2)),
    requestsPerSecond: round(rps),
    errorRate: round(errorRate, 4),
    p50Ms: p50 === null ? null : round(Math.max(p50, 0)),
    p95Ms: p95 === null ? null : round(Math.max(p95, 0)),
    p99Ms: p99 === null ? null : round(Math.max(p99, 0)),
    caps: { ...caps },
    abortedOnErrorRate: aborted,
  };

  const m = (metric: LiveMeasurement['metric'], value: number | null, unit: LiveMeasurement['unit']): LiveMeasurement[] =>
    value === null ? [] : [{ basis: 'measured', metric, value, unit }];
  const measurements: LiveMeasurement[] = [
    ...m('http_req_duration_p50_ms', load.p50Ms, 'ms'),
    ...m('http_req_duration_p95_ms', load.p95Ms, 'ms'),
    ...m('http_req_duration_p99_ms', load.p99Ms, 'ms'),
    ...m('http_req_failed_rate', load.errorRate, 'ratio'),
    ...m('requests_per_second', load.requestsPerSecond, 'rps'),
  ];

  const findings: NormalizedFinding[] = [];
  if (aborted || errorRate > LOAD_LIMITS.abortErrorRate) {
    findings.push({
      scanner: K6_SCANNER,
      scannerVersion: toolVersion,
      ruleId: 'k6.error_rate_over_limit',
      moduleId: '08',
      title: 'The site returned many errors under a small, capped load test',
      description:
        `${(errorRate * 100).toFixed(1)}% of ${load.requestsTotal} requests failed at up to ${load.vusMax} simulated visitors ` +
        `(limit ${(LOAD_LIMITS.abortErrorRate * 100).toFixed(0)}%). ` +
        (aborted ? 'The test stopped itself early to avoid harming the site. ' : '') +
        'This was measured from the runner machine; it is not a forecast of real-world capacity.',
      severity: 'medium',
      confidence: 'likely',
    });
  }
  return { ok: true, load, measurements, findings };
}

function round(v: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}
