import type { LiveEstimate, LiveMeasurement, LiveMetric, NormalizedFinding } from '@audit/shared';
import { cleanText, num, safePath } from '../text.js';

/**
 * Pure parser for one Lighthouse JSON report (LHR, `--output=json`). No I/O, no network.
 *
 * Field names below follow the Lighthouse result shape as documented for v11/v12:
 *   categories.<id>.score (0..1 or null), audits.<id>.numericValue / score / scoreDisplayMode,
 *   configSettings.throttlingMethod / formFactor, lighthouseVersion, finalDisplayedUrl (older: finalUrl), fetchTime.
 * TODO(pin on first install): confirm each field name against the pinned Lighthouse version's output; the
 * fixtures in fixtures/lighthouse-sample.json are hand-written from the documented shape, not captured output.
 *
 * MEASURED vs ESTIMATED: Lighthouse's default throttlingMethod 'simulate' MODELS the numbers from an unthrottled
 * load. Those values go to `estimates`, never `measurements`. The runner asks for 'provided' (real load, no
 * throttling applied) so normal output is measured; if the report says otherwise we follow the report, not our hope.
 */

export const LIGHTHOUSE_SCANNER = 'lighthouse';

/** Audit id -> metric (numericValue is milliseconds, except CLS which is unitless). */
const METRIC_AUDITS: ReadonlyArray<{ audit: string; metric: LiveMetric; unit: 'ms' | 'ratio' }> = [
  { audit: 'first-contentful-paint', metric: 'fcp_ms', unit: 'ms' },
  { audit: 'largest-contentful-paint', metric: 'lcp_ms', unit: 'ms' },
  { audit: 'total-blocking-time', metric: 'tbt_ms', unit: 'ms' },
  { audit: 'cumulative-layout-shift', metric: 'cls', unit: 'ratio' },
  { audit: 'speed-index', metric: 'speed_index_ms', unit: 'ms' },
  // Lighthouse has no TTFB audit; 'server-response-time' (time to the main document's first byte) is the closest.
  { audit: 'server-response-time', metric: 'ttfb_ms', unit: 'ms' },
];

const CATEGORY_METRICS: ReadonlyArray<{ category: string; metric: LiveMetric }> = [
  { category: 'performance', metric: 'performance_score' },
  { category: 'accessibility', metric: 'accessibility_score' },
  { category: 'best-practices', metric: 'best_practices_score' },
  { category: 'seo', metric: 'seo_score' },
];

export interface ParsedLighthouse {
  ok: boolean;
  /** Fixed code when ok is false. */
  reasonCode?: 'not_json' | 'runtime_error' | 'off_origin' | 'no_categories';
  pagePath: string | null;
  toolVersion: string;
  throttlingMethod: 'provided' | 'devtools' | 'simulate' | null;
  formFactor: 'mobile' | 'desktop' | null;
  /** ISO time the page was fetched (report's fetchTime), or null. */
  fetchedAt: string | null;
  measurements: LiveMeasurement[];
  estimates: LiveEstimate[];
  findings: NormalizedFinding[];
  /** Requests the page made, from the 'network-requests' audit (counts toward the lease request cap); 0 if absent. */
  requestCount: number;
}

const EMPTY: Omit<ParsedLighthouse, 'ok' | 'reasonCode'> = {
  requestCount: 0,
  pagePath: null,
  toolVersion: 'unknown',
  throttlingMethod: null,
  formFactor: null,
  fetchedAt: null,
  measurements: [],
  estimates: [],
  findings: [],
};

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * @param raw        the report JSON text (or an already parsed object)
 * @param expectedOrigin  the target origin ("https://example.com"); a report whose final URL is on another origin is
 *                        refused (a redirect off the target must never be recorded as the target's numbers)
 */
export function parseLighthouse(raw: string | unknown, expectedOrigin: string): ParsedLighthouse {
  let lhr: unknown = raw;
  if (typeof raw === 'string') {
    try {
      lhr = JSON.parse(raw);
    } catch {
      return { ok: false, reasonCode: 'not_json', ...EMPTY };
    }
  }
  if (!isRec(lhr)) return { ok: false, reasonCode: 'not_json', ...EMPTY };

  // runtimeError is set when Chrome could not load the page (DNS failure, interstitial, timeout...).
  if (isRec(lhr.runtimeError) && typeof lhr.runtimeError.code === 'string' && lhr.runtimeError.code !== 'NO_ERROR') {
    return { ok: false, reasonCode: 'runtime_error', ...EMPTY };
  }

  const finalUrl = typeof lhr.finalDisplayedUrl === 'string' ? lhr.finalDisplayedUrl : typeof lhr.finalUrl === 'string' ? lhr.finalUrl : '';
  const pagePath = safePath(finalUrl, expectedOrigin);
  if (pagePath === null) return { ok: false, reasonCode: 'off_origin', ...EMPTY };

  const cfg = isRec(lhr.configSettings) ? lhr.configSettings : {};
  const tm = cfg.throttlingMethod;
  const throttlingMethod = tm === 'provided' || tm === 'devtools' || tm === 'simulate' ? tm : null;
  const ff = cfg.formFactor;
  const formFactor = ff === 'mobile' || ff === 'desktop' ? ff : null;
  const toolVersion = cleanText(lhr.lighthouseVersion, 40) || 'unknown';
  const fetchedAt = typeof lhr.fetchTime === 'string' && !Number.isNaN(Date.parse(lhr.fetchTime)) ? new Date(lhr.fetchTime).toISOString() : null;

  const categories = isRec(lhr.categories) ? lhr.categories : {};
  const audits = isRec(lhr.audits) ? lhr.audits : {};
  if (Object.keys(categories).length === 0) return { ok: false, reasonCode: 'no_categories', ...EMPTY, pagePath, toolVersion };

  // Anything but a missing method counts as measured only when the report says the load was not modelled.
  // Unknown throttling (null) is treated as an estimate: never claim a measurement we cannot vouch for.
  const isMeasured = throttlingMethod === 'provided' || throttlingMethod === 'devtools';

  const measurements: LiveMeasurement[] = [];
  const estimates: LiveEstimate[] = [];
  const push = (metric: LiveMetric, value: number, unit: 'ms' | 'score' | 'ratio'): void => {
    if (isMeasured) measurements.push({ basis: 'measured', pagePath, metric, value, unit });
    else estimates.push({ basis: 'estimate', pagePath, metric, value, unit, method: 'lighthouse_simulated_throttling' });
  };

  for (const { category, metric } of CATEGORY_METRICS) {
    const cat = categories[category];
    const score = isRec(cat) ? num(cat.score) : null; // null = Lighthouse could not score it: stored as nothing
    if (score !== null) push(metric, Math.round(score * 100), 'score');
  }
  for (const { audit, metric, unit } of METRIC_AUDITS) {
    const a = audits[audit];
    const v = isRec(a) ? num(a.numericValue) : null;
    if (v !== null) push(metric, unit === 'ms' ? Math.round(v) : Math.round(v * 1000) / 1000, unit);
  }

  return {
    ok: true,
    pagePath,
    toolVersion,
    throttlingMethod,
    formFactor,
    fetchedAt,
    measurements,
    estimates,
    findings: lighthouseFindings(categories, audits, pagePath, toolVersion, isMeasured),
    requestCount: networkRequestCount(audits),
  };
}

/** 'network-requests' audit: details.items has one row per request. Missing = 0 (the runner then adds a margin). */
function networkRequestCount(audits: Rec): number {
  const a = audits['network-requests'];
  const items = isRec(a) && isRec(a.details) && Array.isArray(a.details.items) ? a.details.items.length : 0;
  return Math.min(items, 10_000);
}

/**
 * Failed audits become findings. Lighthouse is a quality tool, not a security scanner, so severities stay low:
 * accessibility failures weighted >= 7 by Lighthouse are 'medium', everything else 'low'. One finding per audit id.
 * The deterministic engine still owns final severity/status; this is only the scanner's proposal.
 */
function lighthouseFindings(categories: Rec, audits: Rec, pagePath: string, version: string, measured: boolean): NormalizedFinding[] {
  const out: NormalizedFinding[] = [];
  const seen = new Set<string>();
  for (const category of ['accessibility', 'best-practices', 'seo', 'performance']) {
    const cat = categories[category];
    if (!isRec(cat) || !Array.isArray(cat.auditRefs)) continue;
    for (const ref of cat.auditRefs) {
      if (!isRec(ref) || typeof ref.id !== 'string' || seen.has(ref.id)) continue;
      const a = audits[ref.id];
      if (!isRec(a)) continue;
      // Only audits that were scored and clearly failed. null/notApplicable/informative/manual are NOT failures.
      const mode = a.scoreDisplayMode;
      const score = num(a.score);
      if (score === null || (mode !== 'binary' && mode !== 'numeric') || score >= 0.5) continue;
      // Performance audits from a modelled run are estimates: do not raise findings from them.
      if (category === 'performance' && !measured) continue;
      const weight = num(ref.weight) ?? 0;
      seen.add(ref.id);
      out.push({
        scanner: LIGHTHOUSE_SCANNER,
        scannerVersion: version,
        ruleId: `lighthouse.${ref.id.replace(/[^a-z0-9-]/gi, '').slice(0, 80)}`,
        // One module per ingest request (FindingsIngestRequest.moduleId): all Lighthouse findings are module 07.
        moduleId: '07',
        title: cleanText(a.title, 200) || ref.id,
        description: `${cleanText(a.description, 500)} Found on ${pagePath} by a ${measured ? 'measured' : 'modelled'} Lighthouse run.`.trim(),
        severity: category === 'accessibility' && weight >= 7 ? 'medium' : 'low',
        confidence: 'likely',
      });
    }
  }
  return out;
}
