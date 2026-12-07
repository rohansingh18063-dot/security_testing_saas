import { z } from 'zod';
import { LIVE_HARD_CAPS, LIVE_HEARTBEAT_SECONDS, type LiveRunKind } from './live-targets.js';

/**
 * Live runner results contract (Phase 5b). Shared by the live runners (audit-worker), the API ingest and the web.
 * Nothing here sends traffic. Every row is tied to a lease issued by the 5a guard (FEATURE_LIVE_SCAN_ENABLED=false
 * by default, so no row can exist until gate G5 is passed).
 *
 * Honesty rules encoded here:
 *  - MEASURED values and ESTIMATED values have different shapes and different tables. A value with
 *    basis 'estimate' (for example a Lighthouse number produced by simulated throttling) can never be stored
 *    as a measurement: LiveMeasurementSchema only accepts basis 'measured'.
 *  - Every result carries its environment and measured_at. A number without them is rejected.
 *  - Text that comes from the target (page paths, rule help text) is hostile: bounded here, rendered as text.
 */

// ------------------------------------------------------------------ tools
export const LIVE_TOOLS = ['lighthouse', 'zap_baseline', 'playwright_axe', 'k6'] as const;
export type LiveTool = (typeof LIVE_TOOLS)[number];

/** Which module a tool reports under, and which 5a lease kind it needs (axe is page loads only, so 'lighthouse'). */
export const LIVE_TOOL_INFO: Readonly<Record<LiveTool, { moduleId: string; leaseKind: LiveRunKind; label: string }>> =
  Object.freeze({
    lighthouse: { moduleId: '07', leaseKind: 'lighthouse', label: 'Lighthouse page-load measurement' },
    zap_baseline: { moduleId: '07', leaseKind: 'zap_baseline', label: 'ZAP passive baseline scan' },
    playwright_axe: { moduleId: '15', leaseKind: 'lighthouse', label: 'Browser crawl and accessibility check' },
    k6: { moduleId: '08', leaseKind: 'load', label: 'k6 load test' },
  });

export const LIVE_RESULT_STATUSES = [
  'completed', // the tool ran to its end and its output was parsed
  'aborted_error_rate', // k6 stopped itself: error rate over the limit (partial data, labelled as such)
  'killed', // kill switch / lease revoked / heartbeat lost: partial data at most
  'failed', // the tool crashed or its output could not be parsed
  'unavailable', // image missing, docker unreachable, flag off, or target not verified: nothing ran
] as const;
export type LiveResultStatus = (typeof LIVE_RESULT_STATUSES)[number];

// ---------------------------------------------------------------- limits
/** Crawl bounds for the browser check (same-origin only; the lease caps are applied on top). */
export const CRAWL_LIMITS = Object.freeze({ maxPages: 25, maxDepth: 2, perPageTimeoutMs: 20_000, maxLinksPerPage: 50 });
/** k6 safety: abort when more than this share of requests fail (after a minimum sample), ramp no faster than this. */
export const LOAD_LIMITS = Object.freeze({
  abortErrorRate: 0.1,
  minSampleBeforeAbort: 20,
  /** Max seconds per ramp stage and the maximum share of the VU cap that one stage may add. */
  rampStageSeconds: 10,
  rampStageShare: 0.34,
  /** Floor so a tiny cap still yields a usable test (never above LIVE_HARD_CAPS). */
  minDurationSeconds: 10,
});
/** Kill-switch polling interval used by every runner: the 5a heartbeat period. */
export const LIVE_KILL_POLL_SECONDS = LIVE_HEARTBEAT_SECONDS;
export const MAX_MEASUREMENTS_PER_RESULT = 500;
export const MAX_PAGES_PER_RESULT = 200;

// ----------------------------------------------------------------- metrics
/** Fixed metric vocabulary: the web maps each to plain language. Anything else is rejected at ingest. */
export const LIVE_METRICS = [
  'performance_score', // 0-100 (Lighthouse category score x 100)
  'accessibility_score',
  'best_practices_score',
  'seo_score',
  'fcp_ms',
  'lcp_ms',
  'tbt_ms',
  'cls',
  'speed_index_ms',
  'ttfb_ms',
  'http_req_duration_p50_ms', // k6
  'http_req_duration_p95_ms',
  'http_req_duration_p99_ms',
  'http_req_failed_rate', // 0..1
  'requests_per_second',
] as const;
export type LiveMetric = (typeof LIVE_METRICS)[number];

export const LIVE_METRIC_UNITS = ['ms', 'score', 'ratio', 'rps'] as const;

export const LiveEnvironmentSchema = z
  .object({
    /** Where the tool ran, in words ("audit-worker container on the platform host, region unknown"). Never an IP. */
    runner: z.string().trim().min(1).max(200),
    toolVersion: z.string().trim().min(1).max(60),
    /** Lighthouse: 'provided' (real network, no throttling), 'devtools', or 'simulate' (modelled). */
    throttlingMethod: z.enum(['provided', 'devtools', 'simulate']).optional(),
    formFactor: z.enum(['mobile', 'desktop']).optional(),
    /** The runner machine's network is NOT the visitor's network: always say so in the UI. */
    note: z.string().trim().max(300).optional(),
  })
  .strict();
export type LiveEnvironment = z.infer<typeof LiveEnvironmentSchema>;

// ------------------------------------------------------------------ rows
const pagePath = z.string().trim().min(1).max(500).startsWith('/');

export const LiveMeasurementSchema = z
  .object({
    /** Literal: an estimate cannot be smuggled in here. */
    basis: z.literal('measured'),
    pagePath: pagePath.optional(),
    metric: z.enum(LIVE_METRICS),
    value: z.number().finite(),
    unit: z.enum(LIVE_METRIC_UNITS),
  })
  .strict();
export type LiveMeasurement = z.infer<typeof LiveMeasurementSchema>;

export const LiveEstimateSchema = z
  .object({
    basis: z.literal('estimate'),
    pagePath: pagePath.optional(),
    metric: z.enum(LIVE_METRICS),
    value: z.number().finite(),
    unit: z.enum(LIVE_METRIC_UNITS),
    /** Why this is an estimate, fixed code ('lighthouse_simulated_throttling'). */
    method: z.enum(['lighthouse_simulated_throttling']),
  })
  .strict();
export type LiveEstimate = z.infer<typeof LiveEstimateSchema>;

export const LivePageSchema = z
  .object({
    pagePath,
    httpStatus: z.number().int().min(0).max(599),
    depth: z.number().int().min(0).max(10),
    /** Accessibility violation counts from axe for this page (null = axe did not run on it). */
    axeViolations: z.number().int().min(0).max(100_000).nullable(),
    axeNodesAffected: z.number().int().min(0).max(1_000_000).nullable(),
  })
  .strict();
export type LivePage = z.infer<typeof LivePageSchema>;

export const LiveLoadResultSchema = z
  .object({
    vusMax: z.number().int().min(0).max(LIVE_HARD_CAPS.maxConcurrentUsers),
    durationSeconds: z.number().min(0).max(LIVE_HARD_CAPS.maxDurationSeconds + 60),
    requestsTotal: z.number().int().min(0).max(LIVE_HARD_CAPS.maxTotalRequests * 2),
    /** requests_total / duration; measured, not a prediction. */
    requestsPerSecond: z.number().min(0).max(100_000),
    errorRate: z.number().min(0).max(1),
    p50Ms: z.number().min(0).nullable(),
    p95Ms: z.number().min(0).nullable(),
    p99Ms: z.number().min(0).nullable(),
    /** Caps in force for this run (copied from the lease), so a reader can see the test was bounded. */
    caps: z
      .object({
        maxRps: z.number().int(),
        maxConcurrentUsers: z.number().int(),
        maxDurationSeconds: z.number().int(),
        maxTotalRequests: z.number().int(),
      })
      .strict(),
    abortedOnErrorRate: z.boolean(),
  })
  .strict();
export type LiveLoadResult = z.infer<typeof LiveLoadResultSchema>;

// ------------------------------------------------------------ ingest (internal)
/**
 * POST /v1/internal/live-results (worker token, scope 'live', bound to the audit). The org comes from the TOKEN.
 * The body names a lease; the API verifies that lease belongs to the org, the audit and the same tool kind, and
 * calls LiveTargetGuard.assertAllowed again before storing anything.
 */
export const LiveResultIngestSchema = z
  .object({
    leaseId: z.string().uuid(),
    auditId: z.string().uuid(),
    targetId: z.string().uuid(),
    tool: z.enum(LIVE_TOOLS),
    status: z.enum(LIVE_RESULT_STATUSES),
    /** Fixed machine code why nothing (or less) ran: 'image_missing', 'kill_switch_org', ... */
    reasonCode: z.string().trim().regex(/^[a-z0-9_]{1,60}$/).optional(),
    environment: LiveEnvironmentSchema,
    startedAt: z.string().datetime(),
    /** When the numbers were taken. Required: an undated measurement is not accepted. */
    measuredAt: z.string().datetime(),
    requestsMade: z.number().int().min(0).max(100_000_000),
    measurements: z.array(LiveMeasurementSchema).max(MAX_MEASUREMENTS_PER_RESULT),
    estimates: z.array(LiveEstimateSchema).max(MAX_MEASUREMENTS_PER_RESULT),
    pages: z.array(LivePageSchema).max(MAX_PAGES_PER_RESULT),
    load: LiveLoadResultSchema.optional(),
    /** Alert/violation counts by severity word, for the summary line. Findings themselves go through /findings. */
    findingCounts: z.record(z.string().max(20), z.number().int().min(0).max(1_000_000)).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    // A result that did not complete must not look like data: 'unavailable' carries nothing at all.
    if (v.status === 'unavailable' && (v.measurements.length || v.estimates.length || v.pages.length || v.load)) {
      ctx.addIssue({ code: 'custom', message: 'unavailable results carry no data' });
    }
    // k6 numbers only come from the k6 tool; the browser tools never post a load block.
    if (v.load && v.tool !== 'k6') ctx.addIssue({ code: 'custom', message: 'load block only for k6' });
    if (v.pages.length && v.tool !== 'playwright_axe' && v.tool !== 'lighthouse') {
      ctx.addIssue({ code: 'custom', message: 'pages only for browser tools' });
    }
  });
export type LiveResultIngest = z.infer<typeof LiveResultIngestSchema>;

/** Worker asks which target an audit should be live-tested against (set when the audit was planned). */
export interface LiveAuditPlanResponse {
  /** null = no target chosen: every live check is 'not_assessed' (reason no_live_target). */
  targetId: string | null;
}

export const SetAuditTargetRequestSchema = z.object({ targetId: z.string().uuid() }).strict();
export type SetAuditTargetRequest = z.infer<typeof SetAuditTargetRequestSchema>;

// ---------------------------------------------------------------- public DTOs
export interface LiveRunResultDto {
  id: string;
  tool: LiveTool;
  status: LiveResultStatus;
  reasonCode: string | null;
  host: string;
  environment: LiveEnvironment;
  measuredAt: string;
  requestsMade: number;
  measurements: LiveMeasurement[];
  /** Always rendered under a separate "Estimates (modelled, not measured)" heading. */
  estimates: LiveEstimate[];
  pages: LivePage[];
  load: LiveLoadResult | null;
}

export interface LiveResultsResponse {
  /** false when FEATURE_LIVE_SCAN_ENABLED is off: the page explains it plainly, results are empty. */
  featureEnabled: boolean;
  auditId: string | null;
  runs: LiveRunResultDto[];
}
