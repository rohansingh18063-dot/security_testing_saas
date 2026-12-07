import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  TERMINAL_AUDIT_STATUSES,
  type FindingDto,
  type SecretsProjectDto,
  type SecuritySecretsResponse,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import {
  SECRETS_MODULE_ID,
  SEVERITY_COUNTS_SQL,
  cappedFindingsSql,
  summariesFromCounts,
  deriveFilesCheck,
  gitHistoryCheck,
  GIT_HISTORY_COUNTS_SQL,
  GIT_HISTORY_LIKE,
  noAuditChecks,
  summarize,
  toFindingDtos,
  type FindingRow,
  type ModuleStateRow,
  type SeverityCountRow,
} from './security.mapper';

interface ProjectAuditRow extends Partial<ModuleStateRow> {
  project_id: string;
  project_name: string;
  source_type?: string | null;
  /** Module 06 result_summary (the worker's history scan report). */
  result_summary?: unknown;
  /** snapshots.history_object_key IS NOT NULL for the audited snapshot. */
  has_history_bundle?: boolean | null;
  audit_id: string | null;
  audit_finished_at: Date | null;
}

// Cap on listed findings PER AUDIT; summary.total and bySeverity come from a COUNT query and stay true.
const MAX_FINDINGS = 5000;

@Injectable()
export class SecurityService {
  private readonly logger = new Logger(SecurityService.name);

  constructor(private readonly db: DbService) {}

  /**
   * GET /v1/security/secrets. Per project: the latest terminal audit that has a module 06 row.
   * Tenant data is read only through withTenant (RLS), with bound parameters.
   */
  async secrets(user: AuthUser, projectId?: string): Promise<SecuritySecretsResponse> {
    const { projects, rows, counts, historyCounts } = await this.db.withTenant(
      { orgId: user.orgId, userId: user.userId },
      async (client) => {
        const p = await client.query<ProjectAuditRow>(
          `SELECT p.id AS project_id, p.name AS project_name, p.source_type,
                  la.audit_id, la.finished_at AS audit_finished_at,
                  la.module_status, la.reason_code, la.reason,
                  la.result_summary, la.has_history_bundle
             FROM projects p
             LEFT JOIN LATERAL (
               SELECT a.id AS audit_id, a.finished_at,
                      m.status AS module_status, m.reason_code, m.reason, m.result_summary,
                      (s.history_object_key IS NOT NULL) AS has_history_bundle
                 FROM audits a
                 JOIN audit_modules m ON m.audit_id = a.id AND m.module_id = $2
                 JOIN snapshots s ON s.id = a.snapshot_id
                WHERE a.project_id = p.id AND a.status = ANY($3::text[])
                ORDER BY a.finished_at DESC NULLS LAST, a.created_at DESC
                LIMIT 1
             ) la ON true
            WHERE p.archived_at IS NULL AND ($1::uuid IS NULL OR p.id = $1::uuid)
            ORDER BY lower(p.name), p.id`,
          [projectId ?? null, SECRETS_MODULE_ID, [...TERMINAL_AUDIT_STATUSES]],
        );

        const auditIds = p.rows.map((r) => r.audit_id).filter((x): x is string => x !== null);
        let found: FindingRow[] = [];
        let counts: SeverityCountRow[] = [];
        let historyCounts: { audit_id: string; n: number | string }[] = [];
        if (auditIds.length > 0) {
          const c = await client.query<SeverityCountRow>(SEVERITY_COUNTS_SQL, [SECRETS_MODULE_ID, auditIds]);
          counts = c.rows;
          // History findings (rule ids 'hist-*') are split out so they never turn 'Secrets in files' red.
          const h = await client.query<{ audit_id: string; n: number | string }>(GIT_HISTORY_COUNTS_SQL, [
            SECRETS_MODULE_ID,
            auditIds,
            GIT_HISTORY_LIKE,
          ]);
          historyCounts = h.rows;
          const f = await client.query<FindingRow>(cappedFindingsSql(MAX_FINDINGS), [SECRETS_MODULE_ID, auditIds]);
          found = f.rows;
        }
        return { projects: p.rows, rows: found, counts, historyCounts };
      },
    );

    // A specific project that RLS hides (other org) or that does not exist looks the same.
    if (projectId !== undefined && projects.length === 0) throw new NotFoundException('Project not found');

    const mapped = toFindingDtos(rows);
    if (mapped.violations > 0) {
      // Counter only: never the offending values.
      this.logger.warn(`secrets response: ${mapped.violations} unmasked value(s) replaced`);
    }
    const byAudit = new Map<string, FindingDto[]>();
    for (const f of mapped.findings) {
      const list = byAudit.get(f.auditId) ?? [];
      list.push(f);
      byAudit.set(f.auditId, list);
    }

    const summaries = summariesFromCounts(counts);
    const historyBy = new Map(historyCounts.map((r) => [r.audit_id, Number(r.n)]));
    return { projects: projects.map((r) => toProjectDto(r, byAudit, summaries, historyBy)) };
  }
}

function toProjectDto(
  r: ProjectAuditRow,
  byAudit: Map<string, FindingDto[]>,
  summaries: Map<string, SecretsProjectDto['summary']>,
  historyBy: Map<string, number>,
): SecretsProjectDto {
  const base = { projectId: r.project_id, projectName: r.project_name };
  if (r.audit_id === null || r.module_status === undefined) {
    return {
      ...base,
      auditId: null,
      auditFinishedAt: null,
      checks: noAuditChecks(),
      findings: [],
      summary: summarize([]),
    };
  }
  const findings = byAudit.get(r.audit_id) ?? [];
  const summary = summaries.get(r.audit_id) ?? summarize([]);
  const moduleState: ModuleStateRow = {
    module_status: r.module_status,
    reason_code: r.reason_code ?? null,
    reason: r.reason ?? null,
  };
  // summary.total counts file AND history findings (both are listed); the files check sees file findings only.
  const historyFindingCount = historyBy.get(r.audit_id) ?? 0;
  return {
    ...base,
    auditId: r.audit_id,
    auditFinishedAt: r.audit_finished_at ? r.audit_finished_at.toISOString() : null,
    checks: [
      deriveFilesCheck(moduleState, Math.max(0, summary.total - historyFindingCount)),
      gitHistoryCheck(moduleState, {
        summary: r.result_summary ?? null,
        historyFindingCount,
        sourceType: r.source_type ?? null,
        hasHistoryBundle: r.has_history_bundle === true,
      }),
    ],
    findings,
    summary,
  };
}
