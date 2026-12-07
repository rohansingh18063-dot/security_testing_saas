import { Injectable, NotFoundException } from '@nestjs/common';
import {
  MODULE_CHECKS,
  MODULE_REGISTRY,
  TERMINAL_AUDIT_STATUSES,
  computeScores,
  type AuditSummaryDto,
  type CheckOutcome,
  type CoverageResponse,
  type OverviewResponse,
  type ProjectOverviewDto,
  type ScoreSummary,
  type ScoreSummaryDto,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { toAuditSummaryDto, type AuditSummaryRow } from '../audits/audits.mapper';
import { DbService } from '../db/db.service';

/** Findings of workstream A that still need attention. */
const OPEN_STATUSES = ['open', 'acknowledged', 'reopened'];
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
const MODULE_NAMES = new Map<string, string>(MODULE_REGISTRY.map((m) => [m.id, m.name]));
const NO_REASON = 'No reason was recorded';
const TREND_POINTS = 20;
const SPARKLINE_POINTS = 12;

interface SummaryRow {
  audit_id: string;
  summary: ScoreSummary;
  created_at: Date;
}

/** Honest worst-case outcome for one module cell of the matrix. */
export function moduleCellOutcome(moduleStatus: string, outcomes: string[] | null): CheckOutcome {
  if (outcomes && outcomes.length > 0) {
    if (outcomes.includes('error')) return 'error';
    if (outcomes.includes('failed')) return 'failed';
    if (outcomes.includes('not_assessed')) return 'not_assessed';
    if (outcomes.every((o) => o === 'not_applicable')) return 'not_applicable';
    return 'passed';
  }
  // No stored check results (audit finished before this feature, or hook failed): never claim passed.
  if (moduleStatus === 'not_applicable') return 'not_applicable';
  if (moduleStatus === 'error') return 'error';
  return 'not_assessed';
}

function toScoreDto(r: SummaryRow): ScoreSummaryDto {
  return { ...r.summary, auditId: r.audit_id, createdAt: r.created_at.toISOString() };
}

function zeroSeverity(): Record<string, number> {
  return Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
}

@Injectable()
export class OverviewService {
  constructor(private readonly db: DbService) {}

  /**
   * GET /v1/overview. Everything is derived from stored rows through withTenant (RLS) with bound
   * parameters; an org with no data gets zeros, nulls and empty lists, never invented numbers.
   */
  async overview(user: AuthUser): Promise<OverviewResponse> {
    const terminal = [...TERMINAL_AUDIT_STATUSES];
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const base = await client.query<{ projects: number | string; audits_running: number | string }>(
        `SELECT (SELECT count(*)::int FROM projects WHERE archived_at IS NULL) AS projects,
                (SELECT count(*)::int FROM audits WHERE status IN ('queued', 'running')) AS audits_running`,
      );
      const open = await client.query<{ severity: string; n: number | string }>(
        `SELECT severity, count(*)::int AS n FROM findings
          WHERE status = ANY($1::text[]) GROUP BY severity`,
        [OPEN_STATUSES],
      );
      const openBy = zeroSeverity();
      for (const r of open.rows) openBy[r.severity] = (openBy[r.severity] ?? 0) + Number(r.n);

      const resolved = await client.query<{ n: number | string }>(
        `SELECT count(DISTINCT e.finding_id)::int AS n
           FROM finding_events e JOIN findings f ON f.id = e.finding_id
          WHERE e.type = 'verified' AND f.status = 'verified_resolved'
            AND e.created_at >= now() - interval '30 days'`,
      );

      const latest = await client.query<SummaryRow>(
        `SELECT s.audit_id, s.summary, s.created_at
           FROM score_summaries s JOIN audits a ON a.id = s.audit_id
          ORDER BY a.created_at DESC LIMIT 1`,
      );

      // Confidence is read from the audit_findings row of the audit that last saw the finding.
      const dist = await client.query<{ severity: string; confidence: string; n: number | string }>(
        `SELECT f.severity, af.confidence, count(*)::int AS n
           FROM findings f
           JOIN finding_occurrences o ON o.finding_id = f.id AND o.audit_id = f.last_seen_audit_id
           JOIN audit_findings af ON af.id = o.audit_finding_id
          WHERE f.status = ANY($1::text[]) AND af.confidence IN ('confirmed', 'likely', 'potential')
          GROUP BY f.severity, af.confidence`,
        [OPEN_STATUSES],
      );
      const riskDistribution = SEVERITIES.map((severity) => {
        const pick = (c: string) =>
          dist.rows
            .filter((r) => r.severity === severity && r.confidence === c)
            .reduce((s, r) => s + Number(r.n), 0);
        return { severity, confirmed: pick('confirmed'), likely: pick('likely'), potential: pick('potential') };
      });

      // Trend: findings reported by each audit (what the audit detected), newest 20, oldest first.
      // "commit" is the first 8 hex chars of the snapshot content hash: uploads carry no git commit.
      const trendRows = await client.query<{ audit_id: string; commit: string; at: Date; open: number | string }>(
        `SELECT a.id AS audit_id, encode(substring(sn.content_hash from 1 for 4), 'hex') AS commit,
                coalesce(a.finished_at, a.created_at) AS at,
                (SELECT count(*)::int FROM audit_findings f WHERE f.audit_id = a.id) AS open
           FROM audits a JOIN snapshots sn ON sn.id = a.snapshot_id
          WHERE a.status = ANY($1::text[])
          ORDER BY a.created_at DESC LIMIT ${TREND_POINTS}`,
        [terminal],
      );
      const trend = trendRows.rows
        .map((r) => ({ auditId: r.audit_id, commit: r.commit, at: r.at.toISOString(), open: Number(r.open) }))
        .reverse();

      // Coverage health over the last 30 days. partial = score summary says so, or the audit
      // itself finished as completed_partial.
      const health = await client.query<{ total: number | string; partial: number | string }>(
        `SELECT count(*)::int AS total,
                (count(*) FILTER (WHERE a.status = 'completed_partial' OR coalesce(s.partial, false)))::int AS partial
           FROM audits a LEFT JOIN score_summaries s ON s.audit_id = a.id
          WHERE a.status = ANY($1::text[]) AND a.created_at >= now() - interval '30 days'`,
        [terminal],
      );
      const reasons = await client.query<{ reason_code: string; reason: string | null; n: number | string }>(
        `SELECT coalesce(c.reason_code, 'unspecified') AS reason_code, min(c.reason) AS reason, count(*)::int AS n
           FROM check_results c JOIN audits a ON a.id = c.audit_id
          WHERE c.outcome IN ('not_assessed', 'error')
            AND a.status = ANY($1::text[]) AND a.created_at >= now() - interval '30 days'
          GROUP BY coalesce(c.reason_code, 'unspecified')
          ORDER BY n DESC, 1 LIMIT 5`,
        [terminal],
      );
      const auditsTotal = Number(health.rows[0]?.total ?? 0);
      const auditsPartial = Number(health.rows[0]?.partial ?? 0);

      const recent = await client.query<AuditSummaryRow>(
        `SELECT a.id, a.project_id, p.name AS project_name, a.profile, a.status, a.created_at, a.finished_at,
                (SELECT jsonb_object_agg(c.status, c.n)
                   FROM (SELECT m.status, count(*)::int AS n FROM audit_modules m
                          WHERE m.audit_id = a.id GROUP BY m.status) c) AS counts
           FROM audits a JOIN projects p ON p.id = a.project_id
          ORDER BY a.created_at DESC LIMIT 10`,
      );
      const recentAudits: AuditSummaryDto[] = recent.rows.map(toAuditSummaryDto);

      // Module matrix: latest terminal audit per project, one cell per module row of that audit.
      const matrix = await client.query<{
        project_id: string;
        project_name: string;
        module_id: string;
        module_status: string;
        outcomes: string[] | null;
      }>(
        `SELECT p.id AS project_id, p.name AS project_name, m.module_id, m.status AS module_status,
                (SELECT array_agg(c.outcome) FROM check_results c
                  WHERE c.audit_id = la.audit_id AND c.module_id = m.module_id) AS outcomes
           FROM projects p
           JOIN LATERAL (
             SELECT a.id AS audit_id FROM audits a
              WHERE a.project_id = p.id AND a.status = ANY($1::text[])
              ORDER BY a.finished_at DESC NULLS LAST, a.created_at DESC LIMIT 1
           ) la ON true
           JOIN audit_modules m ON m.audit_id = la.audit_id
          WHERE p.archived_at IS NULL
          ORDER BY lower(p.name), p.id, m.module_id
          LIMIT 1000`,
        [terminal],
      );
      const moduleMatrix: OverviewResponse['moduleMatrix'] = [];
      for (const r of matrix.rows) {
        let row = moduleMatrix[moduleMatrix.length - 1];
        if (!row || row.projectId !== r.project_id) {
          row = { projectId: r.project_id, projectName: r.project_name, cells: [] };
          moduleMatrix.push(row);
        }
        row.cells.push({ moduleId: r.module_id, outcome: moduleCellOutcome(r.module_status, r.outcomes) });
      }

      const extra = await client.query<{ never_audited: number | string; failed_recent: number | string }>(
        `SELECT (SELECT count(*)::int FROM projects p
                  WHERE p.archived_at IS NULL
                    AND NOT EXISTS (SELECT 1 FROM audits a WHERE a.project_id = p.id AND a.status = ANY($1::text[])))
                  AS never_audited,
                (SELECT count(*)::int FROM audits
                  WHERE status = 'failed' AND created_at >= now() - interval '7 days') AS failed_recent`,
        [terminal],
      );

      const attention: OverviewResponse['attention'] = [];
      const crit = openBy.critical ?? 0;
      const high = openBy.high ?? 0;
      if (crit > 0) {
        attention.push({ kind: 'critical', text: `${crit} open critical finding${crit === 1 ? '' : 's'}`, href: '/findings?severity=critical' });
      }
      if (high > 0) {
        attention.push({ kind: 'high', text: `${high} open high finding${high === 1 ? '' : 's'}`, href: '/findings?severity=high' });
      }
      if (auditsPartial > 0) {
        attention.push({
          kind: 'partial',
          text: `${auditsPartial} of ${auditsTotal} recent audit${auditsTotal === 1 ? '' : 's'} had checks that were not assessed`,
          href: '/coverage',
        });
      }
      const failedRecent = Number(extra.rows[0]?.failed_recent ?? 0);
      if (failedRecent > 0) {
        attention.push({ kind: 'failed_audit', text: `${failedRecent} audit${failedRecent === 1 ? '' : 's'} failed in the last 7 days`, href: '/history' });
      }
      const neverAudited = Number(extra.rows[0]?.never_audited ?? 0);
      if (neverAudited > 0) {
        attention.push({ kind: 'no_audit', text: `${neverAudited} project${neverAudited === 1 ? ' has' : 's have'} not been audited yet`, href: '/projects' });
      }

      return {
        tiles: {
          projects: Number(base.rows[0]?.projects ?? 0),
          openCritical: crit,
          openHigh: high,
          verifiedResolved30d: Number(resolved.rows[0]?.n ?? 0),
          auditsRunning: Number(base.rows[0]?.audits_running ?? 0),
        },
        latestScores: latest.rows[0] ? toScoreDto(latest.rows[0]) : null,
        riskDistribution,
        trend,
        coverageHealth: {
          auditsTotal,
          auditsPartial,
          partialPct: auditsTotal === 0 ? 0 : Math.round((auditsPartial / auditsTotal) * 1000) / 10,
          topReasons: reasons.rows.map((r) => ({
            reasonCode: r.reason_code,
            reason: r.reason ?? NO_REASON,
            count: Number(r.n),
          })),
        },
        recentAudits,
        moduleMatrix,
        attention,
      };
    });
  }

  /** GET /v1/audits/:id/coverage. An audit RLS hides (other org) is a 404. */
  async coverage(user: AuthUser, auditId: string): Promise<CoverageResponse> {
    const data = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const a = await client.query<{ id: string }>(`SELECT id FROM audits WHERE id = $1`, [auditId]);
      if (a.rows.length === 0) return null;
      const checks = await client.query<{
        module_id: string;
        check_id: string;
        outcome: string;
        reason_code: string | null;
        reason: string | null;
        mandatory: boolean;
      }>(
        `SELECT module_id, check_id, outcome, reason_code, reason, mandatory
           FROM check_results WHERE audit_id = $1 ORDER BY module_id, check_id`,
        [auditId],
      );
      return checks.rows;
    });
    if (data === null) throw new NotFoundException('Audit not found');

    const byModule = new Map<string, typeof data>();
    for (const r of data) byModule.set(r.module_id, [...(byModule.get(r.module_id) ?? []), r]);

    // Coverage and partial do not depend on findings, so the shared formula is run with none.
    const scores = computeScores({
      modules: [...byModule].map(([moduleId, rows]) => ({
        moduleId,
        checks: rows.map((c) => ({ checkId: c.check_id, outcome: c.outcome as CheckOutcome, mandatory: c.mandatory })),
        findings: [],
      })),
    });
    const coverageOf = new Map(scores.modules.map((m) => [m.moduleId, m.coverage]));

    return {
      auditId,
      modules: [...byModule].map(([moduleId, rows]) => {
        const planned = MODULE_CHECKS[moduleId] ?? [];
        const names = new Map(planned.map((p) => [p.checkId, p.name]));
        const order = new Map(planned.map((p, i) => [p.checkId, i]));
        return {
          moduleId,
          name: MODULE_NAMES.get(moduleId) ?? moduleId,
          coverage: coverageOf.get(moduleId) ?? 0,
          checks: [...rows]
            .sort((x, y) => (order.get(x.check_id) ?? 99) - (order.get(y.check_id) ?? 99) || x.check_id.localeCompare(y.check_id))
            .map((c) => ({
              checkId: c.check_id,
              name: names.get(c.check_id) ?? c.check_id,
              outcome: c.outcome,
              reasonCode: c.reason_code,
              reason: c.reason,
              mandatory: c.mandatory,
            })),
        };
      }),
      overallCoverage: byModule.size === 0 ? 0 : scores.overall.coverage,
      // No stored checks means nothing was verified: report it as partial, not complete.
      partial: byModule.size === 0 ? true : scores.overall.partial,
    };
  }

  /** GET /v1/audits/:id/scores. 404 when the audit is hidden or has no stored summary. */
  async scores(user: AuthUser, auditId: string): Promise<ScoreSummaryDto> {
    const row = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const a = await client.query<{ id: string }>(`SELECT id FROM audits WHERE id = $1`, [auditId]);
      if (a.rows.length === 0) return 'no_audit' as const;
      const s = await client.query<SummaryRow>(
        `SELECT audit_id, summary, created_at FROM score_summaries WHERE audit_id = $1`,
        [auditId],
      );
      return s.rows[0] ?? ('no_scores' as const);
    });
    if (row === 'no_audit') throw new NotFoundException('Audit not found');
    if (row === 'no_scores') throw new NotFoundException('Scores are not available for this audit');
    return toScoreDto(row);
  }

  /** GET /v1/projects/:id/overview. */
  async projectOverview(user: AuthUser, projectId: string): Promise<ProjectOverviewDto> {
    const terminal = [...TERMINAL_AUDIT_STATUSES];
    const data = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const p = await client.query<{ id: string }>(`SELECT id FROM projects WHERE id = $1`, [projectId]);
      if (p.rows.length === 0) return null;

      const open = await client.query<{ severity: string; n: number | string }>(
        `SELECT severity, count(*)::int AS n FROM findings
          WHERE project_id = $1 AND status = ANY($2::text[]) GROUP BY severity`,
        [projectId, OPEN_STATUSES],
      );
      const latest = await client.query<{ id: string }>(
        `SELECT id FROM audits WHERE project_id = $1 AND status = ANY($2::text[])
          ORDER BY finished_at DESC NULLS LAST, created_at DESC LIMIT 1`,
        [projectId, terminal],
      );
      const latestAuditId = latest.rows[0]?.id ?? null;
      let scores: SummaryRow | null = null;
      if (latestAuditId !== null) {
        const s = await client.query<SummaryRow>(
          `SELECT audit_id, summary, created_at FROM score_summaries WHERE audit_id = $1`,
          [latestAuditId],
        );
        scores = s.rows[0] ?? null;
      }
      const spark = await client.query<{ at: Date; open: number | string }>(
        `SELECT coalesce(a.finished_at, a.created_at) AS at,
                (SELECT count(*)::int FROM audit_findings f WHERE f.audit_id = a.id) AS open
           FROM audits a WHERE a.project_id = $1 AND a.status = ANY($2::text[])
          ORDER BY a.created_at DESC LIMIT ${SPARKLINE_POINTS}`,
        [projectId, terminal],
      );
      return { open: open.rows, latestAuditId, scores, spark: spark.rows };
    });
    if (data === null) throw new NotFoundException('Project not found');

    const openBySeverity = zeroSeverity();
    for (const r of data.open) openBySeverity[r.severity] = (openBySeverity[r.severity] ?? 0) + Number(r.n);
    return {
      projectId,
      latestAuditId: data.latestAuditId,
      scores: data.scores ? toScoreDto(data.scores) : null,
      openBySeverity,
      sparkline: data.spark.map((r) => ({ at: r.at.toISOString(), open: Number(r.open) })).reverse(),
    };
  }
}
