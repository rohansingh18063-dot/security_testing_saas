// Written, not yet run (jest, same style as api-inventory-internal.service.spec.ts).
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { LiveResultsInternalController } from './live-results-internal.controller';
import { LiveResultsService } from './live-results.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const TARGET = '33333333-3333-4333-8333-333333333333';
const LEASE = '44444444-4444-4444-8444-444444444444';
const CAPS = { maxRps: 10, maxConcurrentUsers: 5, maxDurationSeconds: 180, maxTotalRequests: 2000 };

const result = (over: Record<string, unknown> = {}) => ({
  leaseId: LEASE,
  auditId: AUDIT,
  targetId: TARGET,
  tool: 'k6',
  status: 'completed',
  environment: { runner: 'test', toolVersion: '1' },
  startedAt: '2026-12-01T10:00:00.000Z',
  measuredAt: '2026-12-01T10:01:00.000Z',
  requestsMade: 600,
  measurements: [{ basis: 'measured', metric: 'http_req_duration_p95_ms', value: 250, unit: 'ms' }],
  estimates: [],
  pages: [],
  load: { vusMax: 5, durationSeconds: 60, requestsTotal: 600, requestsPerSecond: 10, errorRate: 0.01, p50Ms: 98, p95Ms: 250, p99Ms: 480, caps: CAPS, abortedOnErrorRate: false },
  ...over,
});

function make(opts: { lease?: Record<string, unknown> | null; guardThrows?: boolean } = {}) {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const lease = opts.lease === undefined ? { id: LEASE, target_id: TARGET, audit_id: AUDIT, run_kind: 'load', status: 'finished', caps: CAPS } : opts.lease;
  const query = jest.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    if (sql.includes('FROM live_run_leases')) return { rows: lease ? [lease] : [], rowCount: lease ? 1 : 0 };
    if (sql.startsWith('INSERT INTO live_run_results')) return { rows: [{ id: '55555555-5555-4555-8555-555555555555' }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  const assertAllowed = jest.fn(async () => {
    if (opts.guardThrows) throw new Error('refused');
  });
  const svc = new LiveResultsService({ withTenant } as never, { assertAllowed } as never);
  return { svc, calls, assertAllowed, query };
}

describe('LiveResultsService.ingest', () => {
  const OLD = process.env.FEATURE_LIVE_SCAN_ENABLED;
  afterEach(() => {
    if (OLD === undefined) delete process.env.FEATURE_LIVE_SCAN_ENABLED;
    else process.env.FEATURE_LIVE_SCAN_ENABLED = OLD;
  });

  it('refuses everything while the flag is off (default), touching nothing', async () => {
    delete process.env.FEATURE_LIVE_SCAN_ENABLED;
    const { svc, query } = make();
    await expect(svc.ingest(ORG,result())).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });

  describe('flag on', () => {
    beforeEach(() => {
      process.env.FEATURE_LIVE_SCAN_ENABLED = 'true';
    });

    it('re-validates with the 5a guard by contract name and stores with bound parameters only', async () => {
      const { svc, calls, assertAllowed } = make();
      const r = await svc.ingest(ORG,result());
      expect(r).toEqual({ stored: true, downgraded: false });
      expect(assertAllowed).toHaveBeenCalledWith(TARGET, 'load', expect.objectContaining({ orgId: ORG }));
      const ins = calls.find((c) => c.sql.startsWith('INSERT INTO live_run_results'))!;
      expect(ins.sql).toContain('ON CONFLICT (lease_id, tool) DO NOTHING');
      expect(ins.params).toContain(ORG); // org from the token argument, never the body
      for (const c of calls) expect(c.sql).not.toMatch(/'[^']*http_req_duration/); // values only travel as parameters
    });

    it('a guard refusal at ingest stores a data-less killed row (no partial numbers kept)', async () => {
      const { svc, calls } = make({ guardThrows: true });
      const r = await svc.ingest(ORG,result());
      expect(r.downgraded).toBe(true);
      const ins = calls.find((c) => c.sql.startsWith('INSERT INTO live_run_results'))!;
      expect(ins.params).toContain('killed');
      expect(ins.params).toContain('guard_refused_at_ingest');
      expect(calls.some((c) => c.sql.startsWith('INSERT INTO live_measurements'))).toBe(false);
      expect(calls.some((c) => c.sql.startsWith('INSERT INTO live_load_results'))).toBe(false);
    });

    it('a killed lease also downgrades a "completed" claim', async () => {
      const { svc, calls } = make({ lease: { id: LEASE, target_id: TARGET, audit_id: AUDIT, run_kind: 'load', status: 'killed', caps: CAPS } });
      expect((await svc.ingest(ORG,result())).downgraded).toBe(true);
      expect(calls.some((c) => c.sql.startsWith('INSERT INTO live_measurements'))).toBe(false);
    });

    it('rejects a lease that is missing, of another target/audit, or of the wrong kind', async () => {
      await expect(make({ lease: null }).svc.ingest(ORG,result())).rejects.toBeInstanceOf(ForbiddenException);
      await expect(make({ lease: { id: LEASE, target_id: 'x', audit_id: AUDIT, run_kind: 'load', status: 'running', caps: CAPS } }).svc.ingest(ORG,result())).rejects.toBeInstanceOf(ForbiddenException);
      await expect(make({ lease: { id: LEASE, target_id: TARGET, audit_id: AUDIT, run_kind: 'lighthouse', status: 'running', caps: CAPS } }).svc.ingest(ORG,result())).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects a body whose audit differs from the lease audit (the lease is the binding)', async () => {
      const other = result({ auditId: '99999999-9999-4999-8999-999999999999' });
      await expect(make().svc.ingest(ORG, other)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects load numbers above the lease caps (tampering), instead of clamping', async () => {
      const bad = result({ load: { ...(result().load as object), vusMax: 5, requestsTotal: 99999 } });
      await expect(make().svc.ingest(ORG,bad)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an estimate smuggled into measurements and undated results', async () => {
      const est = result({ measurements: [{ basis: 'estimate', metric: 'lcp_ms', value: 1, unit: 'ms' }] });
      await expect(make().svc.ingest(ORG,est)).rejects.toBeInstanceOf(BadRequestException);
      const undated = result();
      delete (undated as Record<string, unknown>).measuredAt;
      await expect(make().svc.ingest(ORG,undated)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('an unavailable result cannot carry data', async () => {
      await expect(make().svc.ingest(ORG,result({ status: 'unavailable' }))).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});

describe('LiveResultsInternalController', () => {
  const svc = { ingest: jest.fn(), plan: jest.fn() };
  const ctl = new LiveResultsInternalController(svc as never);
  const req = (w: Record<string, unknown> | undefined) => ({ headers: {}, worker: w }) as never;

  it('fails closed when the worker guard did not run, and rejects a malformed audit id', () => {
    expect(() => ctl.ingest(req(undefined), {})).toThrow();
    expect(() => ctl.plan(req({ orgId: ORG, scope: 'live' }), 'not-a-uuid')).toThrow(BadRequestException);
    expect(svc.ingest).not.toHaveBeenCalled();
  });

  it('takes the org from the token, never from the body', () => {
    ctl.plan(req({ orgId: ORG, scope: 'live' }), AUDIT);
    expect(svc.plan).toHaveBeenCalledWith(ORG, AUDIT);
    ctl.ingest(req({ orgId: ORG, scope: 'live' }), { orgId: 'attacker-org' });
    expect(svc.ingest).toHaveBeenCalledWith(ORG, { orgId: 'attacker-org' }); // body orgId is ignored by the schema (strict) in the service
  });
});
