import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  LIVE_TOOL_INFO,
  LiveResultIngestSchema,
  type LiveCaps,
  type LiveEnvironment,
  type LiveResultIngest,
  type LiveResultsResponse,
  type LiveRunResultDto,
  type LiveTool,
} from '@audit/shared';
import type { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { SYSTEM_USER_ID } from '../ingest/ingest.service';
// Contract name from the brief: LiveTargetGuard.assertAllowed(targetId, action). Defined in ./live-target-guard
// (see the note there: 5a staged no class of this name, so 5b ships the contract plus an implementation on top of
// 5a's exported services).
import { LIVE_FLAG_ENV, isLiveScanEnabled } from '../live-targets/live-targets.config';
import { LiveTargetGuard } from './live-target-guard';

interface LeaseRow {
  id: string;
  target_id: string;
  audit_id: string | null;
  run_kind: string;
  status: string;
  caps: LiveCaps;
}

/**
 * Stores and serves live runner results (migration 0028). Tenant data only through DbService.withTenant, bound
 * parameters only, org from the worker TOKEN (never the body).
 *
 * Ingest rules (all must hold, fail closed):
 *   1. FEATURE_LIVE_SCAN_ENABLED is on.
 *   2. The body names a lease of THIS org (token + RLS), whose audit and target equal the body's and whose run kind
 *      fits the tool. (The 'live' token carries no audit id, so the lease is the binding.)
 *   3. LiveTargetGuard.assertAllowed(targetId, kind) passes AGAIN (the worker's authorize call is not trusted).
 *      If the guard now refuses (kill switch flipped mid-run, verification expired) the result is stored as a
 *      data-less 'killed' row: partial numbers from a stopped run are never kept.
 *   4. The lease itself was killed/expired -> same downgrade.
 *   5. Load numbers must fit the lease caps (a result above them is a bug or tampering: rejected, not clamped).
 */
@Injectable()
export class LiveResultsService {
  private readonly logger = new Logger(LiveResultsService.name);

  constructor(
    private readonly db: DbService,
    private readonly guard: LiveTargetGuard,
  ) {}

  // ------------------------------------------------------------------ internal
  /** GET internal plan: which target (if any) was chosen for the audit. */
  async plan(orgId: string, auditId: string): Promise<{ targetId: string | null }> {
    const rows = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (c) => {
      const r = await c.query<{ target_id: string }>('SELECT target_id FROM live_audit_targets WHERE audit_id = $1', [auditId]);
      return r.rows;
    });
    return { targetId: rows[0]?.target_id ?? null };
  }

  async ingest(orgId: string, body: unknown): Promise<{ stored: boolean; downgraded: boolean }> {
    if (!isLiveScanEnabled()) throw new ForbiddenException(`${LIVE_FLAG_ENV} is not enabled`);
    const parsed = LiveResultIngestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      // Field names only: values could echo hostile target text.
      throw new BadRequestException(`Invalid result: ${parsed.error.issues.map((i) => i.path.join('.') || 'body').join(', ')}`);
    }
    const r = parsed.data;

    return this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (c) => {
      const lease = await this.loadLease(c, r.leaseId);
      if (!lease || lease.target_id !== r.targetId || lease.audit_id !== r.auditId) {
        throw new ForbiddenException('Lease does not match this result');
      }
      const kind = LIVE_TOOL_INFO[r.tool].leaseKind;
      if (lease.run_kind !== kind) throw new ForbiddenException('Lease kind does not match the tool');

      // Re-validate with the 5a guard. A refusal downgrades; it does not throw, so the stop itself is recorded.
      let allowed = true;
      try {
        await this.guard.assertAllowed(r.targetId, kind, { orgId, client: c });
      } catch {
        allowed = false;
      }
      const leaseDead = lease.status === 'killed' || lease.status === 'expired';
      const downgrade = !allowed || leaseDead;

      if (!downgrade) this.assertWithinCaps(r, lease.caps);

      const final: LiveResultIngest = downgrade
        ? {
            ...r,
            status: r.status === 'unavailable' ? 'unavailable' : 'killed',
            reasonCode: allowed ? 'lease_ended' : 'guard_refused_at_ingest',
            measurements: [],
            estimates: [],
            pages: [],
            load: undefined,
            findingCounts: undefined,
          }
        : r;
      const stored = await this.insertAll(c, orgId, final);
      this.logger.log(`live result tool=${r.tool} status=${final.status} stored=${stored} downgraded=${downgrade}`);
      return { stored, downgraded: downgrade };
    });
  }

  private async loadLease(c: PoolClient, leaseId: string): Promise<LeaseRow | null> {
    const res = await c.query<LeaseRow>(
      'SELECT id, target_id, audit_id, run_kind, status, caps FROM live_run_leases WHERE id = $1',
      [leaseId],
    );
    return res.rows[0] ?? null;
  }

  /** Numbers above the lease caps cannot come from a correctly capped run. */
  private assertWithinCaps(r: LiveResultIngest, caps: LiveCaps): void {
    if (r.load) {
      if (r.load.vusMax > caps.maxConcurrentUsers || r.load.requestsTotal > caps.maxTotalRequests || r.load.durationSeconds > caps.maxDurationSeconds + 60) {
        throw new BadRequestException('Load result exceeds the lease caps');
      }
    }
    if (r.requestsMade > caps.maxTotalRequests) throw new BadRequestException('Request count exceeds the lease caps');
  }

  private async insertAll(c: PoolClient, orgId: string, r: LiveResultIngest): Promise<boolean> {
    const env: LiveEnvironment = r.environment;
    const head = await c.query<{ id: string }>(
      `INSERT INTO live_run_results
         (org_id, audit_id, target_id, lease_id, tool, status, reason_code, environment, measured_at, started_at,
          requests_made, finding_counts)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12::jsonb)
       ON CONFLICT (lease_id, tool) DO NOTHING
       RETURNING id`,
      [
        orgId, r.auditId, r.targetId, r.leaseId, r.tool, r.status, r.reasonCode ?? null, JSON.stringify(env),
        r.measuredAt, r.startedAt, r.requestsMade, JSON.stringify(r.findingCounts ?? {}),
      ],
    );
    const id = head.rows[0]?.id;
    if (!id) return false; // a retry of an already stored result: idempotent

    if (r.measurements.length > 0) {
      await c.query(
        `INSERT INTO live_measurements (org_id, audit_id, run_result_id, page_path, metric, value, unit)
         SELECT $1, $2, $3, p, m, v, u
           FROM unnest($4::text[], $5::text[], $6::float8[], $7::text[]) AS t(p, m, v, u)`,
        [orgId, r.auditId, id, r.measurements.map((m) => m.pagePath ?? null), r.measurements.map((m) => m.metric),
         r.measurements.map((m) => m.value), r.measurements.map((m) => m.unit)],
      );
    }
    if (r.estimates.length > 0) {
      await c.query(
        `INSERT INTO live_estimates (org_id, audit_id, run_result_id, page_path, metric, value, unit, method)
         SELECT $1, $2, $3, p, m, v, u, x
           FROM unnest($4::text[], $5::text[], $6::float8[], $7::text[], $8::text[]) AS t(p, m, v, u, x)`,
        [orgId, r.auditId, id, r.estimates.map((m) => m.pagePath ?? null), r.estimates.map((m) => m.metric),
         r.estimates.map((m) => m.value), r.estimates.map((m) => m.unit), r.estimates.map((m) => m.method)],
      );
    }
    if (r.pages.length > 0) {
      await c.query(
        `INSERT INTO live_pages (org_id, audit_id, run_result_id, page_path, http_status, depth, axe_violations, axe_nodes_affected)
         SELECT $1, $2, $3, p, s, d, a, n
           FROM unnest($4::text[], $5::int[], $6::int[], $7::int[], $8::int[]) AS t(p, s, d, a, n)
         ON CONFLICT (run_result_id, page_path) DO NOTHING`,
        [orgId, r.auditId, id, r.pages.map((p) => p.pagePath), r.pages.map((p) => p.httpStatus), r.pages.map((p) => p.depth),
         r.pages.map((p) => p.axeViolations), r.pages.map((p) => p.axeNodesAffected)],
      );
    }
    if (r.load) {
      const l = r.load;
      await c.query(
        `INSERT INTO live_load_results
           (run_result_id, org_id, audit_id, vus_max, duration_seconds, requests_total, requests_per_second, error_rate,
            p50_ms, p95_ms, p99_ms, caps, aborted_on_error_rate)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)`,
        [id, orgId, r.auditId, l.vusMax, l.durationSeconds, l.requestsTotal, l.requestsPerSecond, l.errorRate,
         l.p50Ms, l.p95Ms, l.p99Ms, JSON.stringify(l.caps), l.abortedOnErrorRate],
      );
    }
    return true;
  }

  // -------------------------------------------------------------------- public
  /** PUT: choose the live target of an audit. The guard still decides at run time; this only records the choice. */
  async setAuditTarget(orgId: string, userId: string, auditId: string, targetId: string): Promise<{ ok: true }> {
    await this.db.withTenant({ orgId, userId }, async (c) => {
      const t = await c.query('SELECT 1 FROM live_targets WHERE id = $1', [targetId]);
      if (t.rowCount === 0) throw new NotFoundException('Live target not found');
      const a = await c.query('SELECT 1 FROM audits WHERE id = $1', [auditId]);
      if (a.rowCount === 0) throw new NotFoundException('Audit not found');
      // Append-only table: the first choice stands (re-running with another site means a new audit).
      await c.query(
        'INSERT INTO live_audit_targets (audit_id, org_id, target_id, created_by) VALUES ($1, $2, $3, $4) ON CONFLICT (audit_id) DO NOTHING',
        [auditId, orgId, targetId, userId],
      );
    });
    return { ok: true };
  }

  /** GET results of one audit (RLS scopes to the caller's org). Empty list is a normal, honest answer. */
  async resultsForAudit(orgId: string, userId: string, auditId: string): Promise<LiveResultsResponse> {
    const featureEnabled = isLiveScanEnabled();
    return this.db.withTenant({ orgId, userId }, async (c) => {
      const runs = await c.query<RunRow>(
        `SELECT r.id, r.tool, r.status, r.reason_code, r.environment, r.measured_at, r.requests_made, t.host
           FROM live_run_results r JOIN live_targets t ON t.id = r.target_id
          WHERE r.audit_id = $1 ORDER BY r.measured_at ASC LIMIT 20`,
        [auditId],
      );
      const ids = runs.rows.map((x) => x.id);
      if (ids.length === 0) return { featureEnabled, auditId, runs: [] };
      const [meas, est, pages, load] = await Promise.all([
        c.query<MeasRow>('SELECT run_result_id, page_path, metric, value, unit FROM live_measurements WHERE run_result_id = ANY($1::uuid[]) LIMIT 2000', [ids]),
        c.query<EstRow>('SELECT run_result_id, page_path, metric, value, unit, method FROM live_estimates WHERE run_result_id = ANY($1::uuid[]) LIMIT 2000', [ids]),
        c.query<PageRow>('SELECT run_result_id, page_path, http_status, depth, axe_violations, axe_nodes_affected FROM live_pages WHERE run_result_id = ANY($1::uuid[]) ORDER BY depth, page_path LIMIT 1000', [ids]),
        c.query<LoadRow>('SELECT * FROM live_load_results WHERE run_result_id = ANY($1::uuid[])', [ids]),
      ]);
      const dtos: LiveRunResultDto[] = runs.rows.map((x) => ({
        id: x.id,
        tool: x.tool as LiveTool,
        status: x.status as LiveRunResultDto['status'],
        reasonCode: x.reason_code,
        host: x.host,
        environment: x.environment,
        measuredAt: new Date(x.measured_at).toISOString(),
        requestsMade: Number(x.requests_made),
        measurements: meas.rows.filter((m) => m.run_result_id === x.id).map((m) => ({
          basis: 'measured' as const, ...(m.page_path ? { pagePath: m.page_path } : {}), metric: m.metric as never, value: m.value, unit: m.unit as never,
        })),
        estimates: est.rows.filter((m) => m.run_result_id === x.id).map((m) => ({
          basis: 'estimate' as const, ...(m.page_path ? { pagePath: m.page_path } : {}), metric: m.metric as never, value: m.value, unit: m.unit as never, method: m.method as never,
        })),
        pages: pages.rows.filter((p) => p.run_result_id === x.id).map((p) => ({
          pagePath: p.page_path, httpStatus: p.http_status, depth: p.depth, axeViolations: p.axe_violations, axeNodesAffected: p.axe_nodes_affected,
        })),
        load: (() => {
          const l = load.rows.find((y) => y.run_result_id === x.id);
          return l
            ? {
                vusMax: l.vus_max, durationSeconds: l.duration_seconds, requestsTotal: Number(l.requests_total),
                requestsPerSecond: l.requests_per_second, errorRate: l.error_rate, p50Ms: l.p50_ms, p95Ms: l.p95_ms,
                p99Ms: l.p99_ms, caps: l.caps, abortedOnErrorRate: l.aborted_on_error_rate,
              }
            : null;
        })(),
      }));
      return { featureEnabled, auditId, runs: dtos };
    });
  }
}

interface RunRow { id: string; tool: string; status: string; reason_code: string | null; environment: LiveEnvironment; measured_at: Date | string; requests_made: string | number; host: string }
interface MeasRow { run_result_id: string; page_path: string | null; metric: string; value: number; unit: string }
interface EstRow extends MeasRow { method: string }
interface PageRow { run_result_id: string; page_path: string; http_status: number; depth: number; axe_violations: number | null; axe_nodes_affected: number | null }
interface LoadRow {
  run_result_id: string; vus_max: number; duration_seconds: number; requests_total: string | number; requests_per_second: number;
  error_rate: number; p50_ms: number | null; p95_ms: number | null; p99_ms: number | null;
  caps: { maxRps: number; maxConcurrentUsers: number; maxDurationSeconds: number; maxTotalRequests: number }; aborted_on_error_rate: boolean;
}
