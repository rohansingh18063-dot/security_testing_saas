import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIVE_HARD_CAPS, LiveEstimateSchema, LiveMeasurementSchema, LivePageSchema, LiveLoadResultSchema } from '@audit/shared';
import { parseAxeCrawl } from './axe-crawl.js';
import { parseK6Summary } from './k6.js';
import { parseLighthouse } from './lighthouse.js';
import { parseZapBaseline } from './zap.js';
import { planLoadProfile } from '../load-profile.js';

// Written (not run) tests. Fixtures are hand-written from the documented tool output shapes (see each parser).
const fx = (name: string): string => readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8');
const ORIGIN = 'https://shop.example.com';

describe('parseLighthouse', () => {
  it('maps a provided-throttling report to MEASURED values with the path only', () => {
    const r = parseLighthouse(fx('lighthouse-sample.json'), ORIGIN);
    expect(r.ok).toBe(true);
    expect(r.pagePath).toBe('/products'); // query string and fragment dropped
    expect(r.estimates).toHaveLength(0);
    const by = Object.fromEntries(r.measurements.map((m) => [m.metric, m.value]));
    expect(by.performance_score).toBe(72);
    expect(by.accessibility_score).toBe(80);
    expect(by.lcp_ms).toBe(2891);
    expect(by.cls).toBe(0.046);
    expect(by).not.toHaveProperty('seo_score'); // null score stored as nothing, not 0
    for (const m of r.measurements) expect(LiveMeasurementSchema.safeParse(m).success).toBe(true);
  });

  it('raises findings only for scored, failed audits; never for manual/null/passing ones', () => {
    const r = parseLighthouse(fx('lighthouse-sample.json'), ORIGIN);
    const ids = r.findings.map((f) => f.ruleId).sort();
    expect(ids).toEqual(['lighthouse.image-alt', 'lighthouse.unused-javascript']);
    expect(r.findings.find((f) => f.ruleId === 'lighthouse.image-alt')!.severity).toBe('medium');
    expect(JSON.stringify(r.findings)).not.toContain('<b>');
  });

  it('puts simulated-throttling numbers in ESTIMATES, never measurements, and raises no performance findings', () => {
    const doc = JSON.parse(fx('lighthouse-sample.json'));
    doc.configSettings.throttlingMethod = 'simulate';
    const r = parseLighthouse(doc, ORIGIN);
    expect(r.measurements).toHaveLength(0);
    expect(r.estimates.length).toBeGreaterThan(5);
    for (const e of r.estimates) expect(LiveEstimateSchema.safeParse(e).success).toBe(true);
    expect(r.findings.map((f) => f.ruleId)).not.toContain('lighthouse.unused-javascript');
  });

  it('treats unknown throttling as an estimate (never claims a measurement it cannot vouch for)', () => {
    const doc = JSON.parse(fx('lighthouse-sample.json'));
    delete doc.configSettings.throttlingMethod;
    expect(parseLighthouse(doc, ORIGIN).measurements).toHaveLength(0);
  });

  it('refuses a report whose final URL is off the target origin, a runtime error and non-JSON', () => {
    expect(parseLighthouse(fx('lighthouse-sample.json'), 'https://other.example.com').reasonCode).toBe('off_origin');
    const doc = JSON.parse(fx('lighthouse-sample.json'));
    doc.runtimeError = { code: 'DNS_FAILURE' };
    expect(parseLighthouse(doc, ORIGIN).reasonCode).toBe('runtime_error');
    expect(parseLighthouse('not json', ORIGIN).reasonCode).toBe('not_json');
  });
});

describe('parseZapBaseline', () => {
  const r = parseZapBaseline(fx('zap-baseline-sample.json'), ORIGIN);

  it('maps risk codes and confidence, and counts', () => {
    expect(r.ok).toBe(true);
    expect(r.findings.map((f) => [f.ruleId, f.severity, f.confidence])).toEqual([
      ['zap.10038', 'medium', 'likely'],
      ['zap.10020', 'low', 'potential'],
      ['zap.10027', 'info', 'potential'],
    ]);
    expect(r.findings[0]!.cwe).toEqual(['CWE-693']);
    expect(r.counts).toEqual({ medium: 1, low: 1, info: 1 });
  });

  it('drops alerts that are only about another origin', () => {
    expect(r.droppedOffOrigin).toBe(1);
    expect(r.findings.some((f) => f.ruleId === 'zap.90000')).toBe(false);
  });

  it('never keeps evidence, attack text, query strings or HTML', () => {
    const text = JSON.stringify(r.findings);
    expect(text).not.toContain('FAKE-EVIDENCE-SECRET');
    expect(text).not.toContain('FAKE-QUERY-TOKEN');
    expect(text).not.toContain('<p>');
    expect(r.findings[0]!.description).toContain('GET /products');
  });

  it('a site with zero alerts is a completed scan; an unparsable report is not ok', () => {
    expect(parseZapBaseline({ '@version': '2.15', site: [{ alerts: [] }] }, ORIGIN).ok).toBe(true);
    expect(parseZapBaseline('{', ORIGIN).ok).toBe(false);
    expect(parseZapBaseline({ site: [] }, ORIGIN).reasonCode).toBe('no_site');
  });
});

describe('parseAxeCrawl', () => {
  const r = parseAxeCrawl(fx('axe-crawl-sample.json'), ORIGIN);

  it('keeps only same-origin pages, path only, and lists failed loads honestly', () => {
    expect(r.pages.map((p) => p.pagePath)).toEqual(['/', '/about', '/slow']);
    const slow = r.pages.find((p) => p.pagePath === '/slow')!;
    expect(slow.axeViolations).toBeNull(); // axe never ran: not shown as 0
    expect(slow.httpStatus).toBe(0);
    for (const p of r.pages) expect(LivePageSchema.safeParse(p).success).toBe(true);
    expect(r.truncated).toBe(true);
    expect(r.pagesWithAxe).toBe(2);
  });

  it('aggregates one finding per rule across pages and maps impact', () => {
    const alt = r.findings.find((f) => f.ruleId === 'axe.image-alt')!;
    expect(alt.severity).toBe('high');
    expect(alt.description).toContain('2 page(s) (4 element(s))');
    expect(r.findings.find((f) => f.ruleId === 'axe.color-contrast')!.severity).toBe('medium');
  });

  it('never carries page markup', () => {
    expect(JSON.stringify(r)).not.toContain('fake@example.com');
  });

  it('reports no_pages when nothing on-origin was reached', () => {
    expect(parseAxeCrawl({ pages: [{ url: 'https://evil.example.net/' }] }, ORIGIN).reasonCode).toBe('no_pages');
  });
});

describe('parseK6Summary', () => {
  const caps = { maxRps: 10, maxConcurrentUsers: 5, maxDurationSeconds: 60, maxTotalRequests: 2000 };

  it('maps the handleSummary shape to measured load numbers within caps', () => {
    const r = parseK6Summary(fx('k6-summary-sample.json'), caps, '0.55.0-FIXTURE', false);
    expect(r.ok).toBe(true);
    expect(r.load).toMatchObject({ vusMax: 5, requestsTotal: 600, p95Ms: 250.4, p99Ms: 480.9, errorRate: 0.01, abortedOnErrorRate: false });
    expect(LiveLoadResultSchema.safeParse(r.load).success).toBe(true);
    expect(r.findings).toHaveLength(0);
    for (const m of r.measurements) expect(LiveMeasurementSchema.safeParse(m).success).toBe(true);
  });

  it('raises a finding when aborted or the error rate is over the limit', () => {
    const doc = JSON.parse(fx('k6-summary-sample.json'));
    doc.metrics.http_req_failed.values.rate = 0.4;
    const r = parseK6Summary(doc, caps, '0.55.0', true);
    expect(r.findings[0]!.ruleId).toBe('k6.error_rate_over_limit');
    expect(r.load!.abortedOnErrorRate).toBe(true);
  });

  it('clamps numbers a tampered summary could use to exceed the caps', () => {
    const doc = JSON.parse(fx('k6-summary-sample.json'));
    doc.metrics.vus_max.values.max = 5000;
    doc.metrics.http_reqs.values.count = 99_999_999;
    const r = parseK6Summary(doc, caps, '0.55.0', false);
    expect(r.load!.vusMax).toBe(5);
    expect(r.load!.requestsTotal).toBe(4000);
  });

  it('rejects empty or non-JSON output', () => {
    expect(parseK6Summary('x', caps, 'v', false).ok).toBe(false);
    expect(parseK6Summary({ metrics: { http_reqs: { values: { count: 0 } } } }, caps, 'v', false).reasonCode).toBe('no_requests');
  });
});

describe('planLoadProfile', () => {
  it('ramps in steps, never exceeds caps or total duration', () => {
    const p = planLoadProfile({ maxRps: 10, maxConcurrentUsers: 9, maxDurationSeconds: 180, maxTotalRequests: 2000 });
    expect(p.totalSeconds).toBe(180);
    expect(p.stages.map((s) => s.target)).toEqual([3, 6, 9, 9, 0]);
    expect(Math.max(...p.stages.map((s) => s.target))).toBeLessThanOrEqual(9);
    expect(p.stages[0]!.durationSeconds).toBeLessThanOrEqual(10);
    expect(p.sleepSeconds).toBeCloseTo(0.9, 2); // 9 VUs / 10 rps
  });

  it('clamps a lease above the platform hard caps (defence in depth)', () => {
    const p = planLoadProfile({ maxRps: 9999, maxConcurrentUsers: 9999, maxDurationSeconds: 99999, maxTotalRequests: 99999999 });
    expect(p.vus).toBe(LIVE_HARD_CAPS.maxConcurrentUsers);
    expect(p.totalSeconds).toBe(LIVE_HARD_CAPS.maxDurationSeconds);
    expect(p.maxTotalRequests).toBe(LIVE_HARD_CAPS.maxTotalRequests);
    expect(p.maxRps).toBe(LIVE_HARD_CAPS.maxRps);
  });

  it('keeps a short run inside its duration', () => {
    const p = planLoadProfile({ maxRps: 1, maxConcurrentUsers: 1, maxDurationSeconds: 5, maxTotalRequests: 10 });
    expect(p.totalSeconds).toBe(10); // minimum usable duration, still tiny
    expect(p.stages.every((s) => s.durationSeconds >= 1)).toBe(true);
  });
});
