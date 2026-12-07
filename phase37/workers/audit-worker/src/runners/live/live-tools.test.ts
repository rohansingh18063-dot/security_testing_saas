import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { loadLiveConfig } from './live-config.js';
import type { Lease } from './live-session.js';
import { k6Spec, lighthouseSpec, zapSpec, type ToolDeps } from './live-tools.js';

// Written (not run). Fixtures live in workers/live-runner/fixtures (hand-written from documented output shapes).
const fx = (n: string) => readFileSync(new URL(`../../../../live-runner/fixtures/${n}`, import.meta.url), 'utf8');

const lease: Lease = {
  leaseId: '22222222-2222-4222-8222-222222222222',
  targetId: '33333333-3333-4333-8333-333333333333',
  origin: 'https://shop.example.com',
  scheme: 'https',
  host: 'shop.example.com',
  port: 443,
  pinnedIp: '93.184.216.34',
  caps: { maxRps: 10, maxConcurrentUsers: 5, maxDurationSeconds: 60, maxTotalRequests: 2000 },
};

function deps(files: Record<string, string>, exitCode = 0) {
  const runContainer = vi.fn(async () => ({ exitCode, durationMs: 30_000 }));
  const d: ToolDeps = {
    cfg: loadLiveConfig({ LIVE_EGRESS_NETWORK: 'audit-live-egress' }),
    runContainer,
    readOutput: async (_dir, file) => files[file] ?? null,
    now: () => new Date('2026-12-01T10:00:00.000Z'),
  };
  return { d, runContainer };
}
const run = (s: ReturnType<typeof lighthouseSpec>) => s.execute({ lease, signal: new AbortController().signal, outDir: '/out' });

describe('tool specs', () => {
  it('are unavailable (not_assessed) when no egress network is configured', () => {
    const d = { ...deps({}).d, cfg: loadLiveConfig({}) };
    for (const s of [lighthouseSpec(d), zapSpec(d), k6Spec(d)]) expect(s.unavailable?.reasonCode).toBe('live_network_missing');
  });

  it('refuse a bridge/host/none network in config', () => {
    for (const n of ['host', 'none', 'bridge', 'a b']) expect(loadLiveConfig({ LIVE_EGRESS_NETWORK: n }).egressNetwork).toBeNull();
  });

  it('lighthouse: container env comes from the lease; measured rows count as data', async () => {
    const { d, runContainer } = deps({ 'lighthouse-1.json': fx('lighthouse-sample.json') });
    const out = await run(lighthouseSpec(d));
    const opts = (runContainer.mock.calls[0] as unknown as [{ env: Record<string, string>; pinnedIp: string; host: string }])[0];
    expect(opts.env.TARGET_ORIGIN).toBe('https://shop.example.com');
    expect(opts.pinnedIp).toBe('93.184.216.34');
    expect(out.status).toBe('completed');
    expect(out.dataPoints).toBe(out.measurements.length);
    expect(out.estimates).toHaveLength(0);
  });

  it('lighthouse: modelled-only output does not count as assessed data', async () => {
    const doc = JSON.parse(fx('lighthouse-sample.json'));
    doc.configSettings.throttlingMethod = 'simulate';
    const out = await run(lighthouseSpec(deps({ 'lighthouse-1.json': JSON.stringify(doc) }).d));
    expect(out.measurements).toHaveLength(0);
    expect(out.dataPoints).toBe(0);
  });

  it('lighthouse: no readable report is a failed run, not a pass', async () => {
    const out = await run(lighthouseSpec(deps({}).d));
    expect(out).toMatchObject({ status: 'failed', dataPoints: 0, reasonCode: 'report_unreadable' });
  });

  it('zap: a clean passive scan is assessed data; request count is the conservative time-based bound', async () => {
    const out = await run(zapSpec(deps({ 'zap.json': JSON.stringify({ '@version': '2.15', site: [{ alerts: [] }] }) }).d));
    expect(out).toMatchObject({ status: 'completed', dataPoints: 1 });
    expect(out.requestsMade).toBe(300); // 30 s x 10 rps, under the 2000 cap
  });

  it('k6: exit code 99 with an error rate over the limit is aborted_error_rate with a finding', async () => {
    const doc = JSON.parse(fx('k6-summary-sample.json'));
    doc.metrics.http_req_failed.values.rate = 0.5;
    const out = await run(k6Spec(deps({ 'k6-summary.json': JSON.stringify(doc) }, 99).d));
    expect(out.status).toBe('aborted_error_rate');
    expect(out.load?.abortedOnErrorRate).toBe(true);
    expect(out.findings).toHaveLength(1);
  });

  it('k6: exit 99 from the request cap alone (low error rate) is a normal completed run', async () => {
    const out = await run(k6Spec(deps({ 'k6-summary.json': fx('k6-summary-sample.json') }, 99).d));
    expect(out.status).toBe('completed');
    expect(out.load?.abortedOnErrorRate).toBe(false);
  });
});
