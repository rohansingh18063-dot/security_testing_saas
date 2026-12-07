import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  parseAxeCrawl,
  parseK6Summary,
  parseLighthouse,
  parseZapBaseline,
  planLoadProfile,
  type ParsedLighthouse,
} from '@audit/live-runner';
import { CRAWL_LIMITS, LOAD_LIMITS, type NormalizedFinding } from '@audit/shared';
import { runLiveContainer, type RunLiveContainerOpts } from './live-container.js';
import type { LiveConfig } from './live-config.js';
import type { Lease, ToolOutput, ToolSpec } from './live-session.js';

/**
 * The four tool specs. Each one: build the container options from the LEASE (never from anything the target said),
 * run the container, read its output file with a size cap, parse with the pure parsers, and return a ToolOutput.
 * They never talk to the API: runLiveTool does, so the safety order stays in one place.
 */

export interface ToolDeps {
  cfg: LiveConfig;
  runContainer: (o: RunLiveContainerOpts) => Promise<{ exitCode: number; durationMs: number }>;
  /** Test seam: reads an output file (already size capped). Returns null when the file does not exist. */
  readOutput: (dir: string, file: string) => Promise<string | null>;
  now: () => Date;
}

const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;

export async function readCappedFile(dir: string, file: string): Promise<string | null> {
  const p = join(dir, file);
  try {
    const s = await stat(p);
    if (!s.isFile() || s.size > MAX_OUTPUT_BYTES) return null; // an oversized or non-regular file is treated as missing
    return await readFile(p, 'utf8');
  } catch {
    return null;
  }
}

export const defaultToolDeps = (cfg: LiveConfig): ToolDeps => ({
  cfg,
  runContainer: (o) => runLiveContainer({ ...o, dockerBin: cfg.dockerBin }),
  readOutput: readCappedFile,
  now: () => new Date(),
});

const unavailableNet = (cfg: LiveConfig) =>
  cfg.egressNetwork === null
    ? { reasonCode: 'live_network_missing', reason: 'No firewalled network is configured for live tests, so nothing was tested.' }
    : undefined;

const containerName = (tool: string, lease: Lease) => `audit-live-${tool}-${lease.leaseId.slice(0, 8)}`;
const baseOpts = (d: ToolDeps, tool: string, image: string, lease: Lease, outDir: string, signal: AbortSignal) => ({
  image,
  name: containerName(tool, lease),
  network: d.cfg.egressNetwork as string, // non-null: `unavailable` stops the run earlier
  host: lease.host,
  pinnedIp: lease.pinnedIp,
  outDir,
  timeoutMs: lease.caps.maxDurationSeconds * 1000,
  signal,
});
const targetEnv = (lease: Lease) => ({ TARGET_ORIGIN: lease.origin, TARGET_HOST: lease.host, PINNED_IP: lease.pinnedIp });

function severityCounts(findings: NormalizedFinding[]): Record<string, number> {
  const c: Record<string, number> = {};
  for (const f of findings) c[f.severity] = (c[f.severity] ?? 0) + 1;
  return c;
}

const failedOutput = (d: ToolDeps, scanner: string, reasonCode: string, started: string): ToolOutput => ({
  status: 'failed',
  reasonCode,
  environment: { runner: 'live runner container on the platform host', toolVersion: 'unknown' },
  startedAt: started,
  measuredAt: d.now().toISOString(),
  measurements: [],
  estimates: [],
  pages: [],
  findings: [],
  scanner,
  scannerVersion: 'unknown',
  requestsMade: 0,
  dataPoints: 0,
});

// ------------------------------------------------------------------ Lighthouse (module 07)
export function lighthouseSpec(d: ToolDeps): ToolSpec {
  return {
    tool: 'lighthouse',
    image: d.cfg.images.lighthouse,
    unavailable: unavailableNet(d.cfg),
    async execute({ lease, signal, outDir }) {
      const started = d.now().toISOString();
      const paths = d.cfg.pagePaths;
      await d.runContainer({
        ...baseOpts(d, 'lighthouse', d.cfg.images.lighthouse, lease, outDir, signal),
        env: { ...targetEnv(lease), LH_PATHS: paths.join(' '), LH_FORM_FACTOR: 'desktop' },
        homeTmpfs: '/home/runner',
        memory: '2g',
        cpus: '2',
        shmSize: '256m',
      });

      const parsed: ParsedLighthouse[] = [];
      let firstFailure = 'report_unreadable';
      for (let i = 1; i <= paths.length; i++) {
        const raw = await d.readOutput(outDir, `lighthouse-${i}.json`);
        if (raw === null) continue;
        const p = parseLighthouse(raw, lease.origin);
        if (p.ok) parsed.push(p);
        else firstFailure = p.reasonCode === 'runtime_error' ? 'page_load_failed' : (p.reasonCode ?? firstFailure);
      }
      if (parsed.length === 0) return failedOutput(d, 'lighthouse', firstFailure, started);

      const first = parsed[0]!;
      const seen = new Set<string>();
      const findings: NormalizedFinding[] = [];
      for (const p of parsed) for (const f of p.findings) if (!seen.has(f.ruleId)) (seen.add(f.ruleId), findings.push(f));
      const measurements = parsed.flatMap((p) => p.measurements);
      const estimates = parsed.flatMap((p) => p.estimates);
      return {
        status: 'completed',
        environment: {
          runner: 'headless Chromium in a container on the platform host',
          toolVersion: first.toolVersion,
          ...(first.throttlingMethod ? { throttlingMethod: first.throttlingMethod } : {}),
          ...(first.formFactor ? { formFactor: first.formFactor } : {}),
          note: 'Measured from the platform runner network, not from your visitors devices or locations.',
        },
        startedAt: started,
        measuredAt: first.fetchedAt ?? d.now().toISOString(),
        measurements,
        estimates,
        pages: [],
        findings,
        scanner: 'lighthouse',
        scannerVersion: first.toolVersion,
        findingCounts: severityCounts(findings),
        // Count Chrome's own network-requests audit; assume 50 per page when the report lacks it (conservative).
        requestsMade: parsed.reduce((s, p) => s + (p.requestCount > 0 ? p.requestCount : 50), 0),
        // Only MEASURED rows count as assessed data: a run that produced only modelled numbers is not_assessed.
        dataPoints: measurements.length,
      };
    },
  };
}

// ------------------------------------------------------------------ ZAP baseline (module 07)
export function zapSpec(d: ToolDeps): ToolSpec {
  return {
    tool: 'zap_baseline',
    image: d.cfg.images.zap,
    unavailable: unavailableNet(d.cfg),
    async execute({ lease, signal, outDir }) {
      const started = d.now().toISOString();
      // Spider minutes from the duration cap (1..3). The wall-clock timeout in baseOpts is the real stop.
      const minutes = Math.min(3, Math.max(1, Math.floor(lease.caps.maxDurationSeconds / 120)));
      const run = await d.runContainer({
        ...baseOpts(d, 'zap', d.cfg.images.zap, lease, outDir, signal),
        env: { TARGET_ORIGIN: lease.origin, ZAP_SPIDER_MINUTES: String(minutes) },
        outTarget: '/zap/wrk',
        homeTmpfs: '/home/zap',
        user: d.cfg.zapUser,
        memory: '2g',
        cpus: '2',
      });
      const raw = await d.readOutput(outDir, 'zap.json');
      if (raw === null) return failedOutput(d, 'zap-baseline', 'report_missing', started);
      const p = parseZapBaseline(raw, lease.origin);
      if (!p.ok) return failedOutput(d, 'zap-baseline', p.reasonCode ?? 'report_unreadable', started);
      return {
        status: 'completed',
        environment: {
          runner: 'ZAP baseline (passive rules only) in a container on the platform host',
          toolVersion: p.toolVersion,
          note: 'Passive scan: it reads responses and does not attack. It cannot prove the site is free of weaknesses.',
        },
        startedAt: started,
        measuredAt: d.now().toISOString(),
        measurements: [],
        estimates: [],
        pages: [],
        findings: p.findings,
        scanner: 'zap-baseline',
        scannerVersion: p.toolVersion,
        findingCounts: p.counts,
        // ZAP baseline does not report its request count. Assume it ran at the rate cap for the whole time and
        // report that (bounded by the total cap): an over-estimate protects the cap, an under-estimate would not.
        requestsMade: Math.min(lease.caps.maxTotalRequests, Math.ceil((run.durationMs / 1000) * lease.caps.maxRps)),
        // A completed passive scan with zero alerts is still an assessment (of the pages the spider reached).
        dataPoints: 1,
      };
    },
  };
}

// ------------------------------------------------------------------ Playwright + axe (module 15)
export function axeSpec(d: ToolDeps): ToolSpec {
  return {
    tool: 'playwright_axe',
    image: d.cfg.images.axe,
    unavailable: unavailableNet(d.cfg),
    async execute({ lease, signal, outDir }) {
      const started = d.now().toISOString();
      await d.runContainer({
        ...baseOpts(d, 'axe', d.cfg.images.axe, lease, outDir, signal),
        env: {
          ...targetEnv(lease),
          CRAWL_MAX_PAGES: String(CRAWL_LIMITS.maxPages),
          CRAWL_MAX_DEPTH: String(CRAWL_LIMITS.maxDepth),
          CRAWL_MAX_REQUESTS: String(lease.caps.maxTotalRequests),
          CRAWL_MAX_RPS: String(lease.caps.maxRps),
        },
        homeTmpfs: '/home/pwuser',
        memory: '2g',
        cpus: '2',
        shmSize: '512m',
      });
      const raw = await d.readOutput(outDir, 'axe-crawl.json');
      if (raw === null) return failedOutput(d, 'playwright-axe', 'report_missing', started);
      const p = parseAxeCrawl(raw, lease.origin);
      if (!p.ok) return failedOutput(d, 'playwright-axe', p.reasonCode ?? 'report_unreadable', started);
      return {
        status: 'completed',
        environment: {
          runner: 'headless Chromium with axe-core in a container on the platform host',
          toolVersion: p.toolVersion,
          note:
            `Crawled ${p.pages.length} page(s) of the same site only (limit ${CRAWL_LIMITS.maxPages}, depth ${CRAWL_LIMITS.maxDepth})` +
            `${p.truncated ? '; more pages exist that were not tested' : ''}. Automated rules find only part of all accessibility problems.`,
        },
        startedAt: started,
        measuredAt: d.now().toISOString(),
        measurements: [],
        estimates: [],
        pages: p.pages,
        findings: p.findings,
        scanner: 'playwright-axe',
        scannerVersion: p.toolVersion,
        findingCounts: severityCounts(p.findings),
        // The container counts every request the browser sent; 0 (missing) falls back to the whole cap.
        requestsMade: p.requestsMade > 0 ? p.requestsMade : lease.caps.maxTotalRequests,
        // Only pages where axe really ran count as assessed.
        dataPoints: p.pagesWithAxe,
      };
    },
  };
}

// ------------------------------------------------------------------ k6 (module 08)
export function k6Spec(d: ToolDeps): ToolSpec {
  return {
    tool: 'k6',
    image: d.cfg.images.k6,
    unavailable: unavailableNet(d.cfg),
    async execute({ lease, signal, outDir }) {
      const started = d.now().toISOString();
      const profile = planLoadProfile(lease.caps);
      const run = await d.runContainer({
        ...baseOpts(d, 'k6', d.cfg.images.k6, lease, outDir, signal),
        // Our plan is never longer than the lease; +15 s lets k6 write its summary before the hard timeout.
        timeoutMs: (profile.totalSeconds + 15) * 1000,
        env: {
          TARGET_ORIGIN: lease.origin,
          K6_PATHS: d.cfg.pagePaths.join(','),
          K6_PROFILE: JSON.stringify(profile),
          K6_HARD_MAX_VUS: String(lease.caps.maxConcurrentUsers),
          K6_HARD_MAX_REQUESTS: String(lease.caps.maxTotalRequests),
          K6_HARD_MAX_SECONDS: String(lease.caps.maxDurationSeconds),
        },
        memory: '512m',
        cpus: '1',
      });
      const raw = await d.readOutput(outDir, 'k6-summary.json');
      if (raw === null) return failedOutput(d, 'k6', 'report_missing', started);
      // k6 exits 99 when a threshold with abortOnFail trips. That is either our error-rate guard or the request cap;
      // only an error rate over the limit counts as "aborted on error rate".
      const first = parseK6Summary(raw, lease.caps, 'unknown', false);
      const aborted = run.exitCode === 99 && first.load !== null && first.load.errorRate > LOAD_LIMITS.abortErrorRate;
      const p = aborted ? parseK6Summary(raw, lease.caps, 'unknown', true) : first;
      if (!p.ok || p.load === null) return failedOutput(d, 'k6', p.reasonCode ?? 'report_unreadable', started);
      return {
        status: aborted ? 'aborted_error_rate' : 'completed',
        environment: {
          runner: 'k6 in a container on the platform host',
          toolVersion: 'see image label',
          note: 'Measured from the platform runner network during this run. It is not a forecast of real-world capacity.',
        },
        startedAt: started,
        measuredAt: d.now().toISOString(),
        measurements: p.measurements,
        estimates: [],
        pages: [],
        load: p.load,
        findings: p.findings,
        scanner: 'k6',
        scannerVersion: 'see image label',
        findingCounts: severityCounts(p.findings),
        requestsMade: p.load.requestsTotal,
        dataPoints: p.measurements.length,
      };
    },
  };
}
