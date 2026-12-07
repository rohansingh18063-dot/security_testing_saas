import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  TERMINAL_AUDIT_STATUSES,
  type FindingDto,
  type SecurityModuleProjectDto,
  type SecurityModuleResponse,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import {
  APPSEC_SPEC,
  INFRA_SPEC,
  SEVERITY_COUNTS_SQL,
  cappedFindingsSql,
  summariesFromCounts,
  deriveModuleCheck,
  noAuditCheck,
  summarize,
  toFindingDtos,
  type FindingRow,
  type ModuleSpec,
  type ModuleStateRow,
  type SeverityCountRow,
} from './security-modules.mapper';

interface ProjectAuditRow extends Partial<ModuleStateRow> {
  project_id: string;
  project_name: string;
  audit_id: string | null;
  audit_finished_at: Date | null;
}

// Cap on listed findings PER AUDIT; summary.total and bySeverity come from a COUNT query and stay true.
const MAX_FINDINGS = 5000;

@Injectable()
export class SecurityModulesService {
  private readonly logger = new Logger(SecurityModulesService.name);

  constructor(private readonly db: DbService) {}

  /** GET /v1/security/appsec (module 01). */
  appsec(user: AuthUser, projectId?: string): Promise<SecurityModuleResponse> {
    return this.forModule(APPSEC_SPEC, user, projectId);
  }

  /** GET /v1/security/infrastructure (module 13). */
  infrastructure(user: AuthUser, projectId?: string): Promise<SecurityModuleResponse> {
    return this.forModule(INFRA_SPEC, user, projectId);
  }

  /**
   * Same derivation as /v1/security/secrets: per project, the latest terminal audit that has a row
   * for this module. Tenant data is read only through withTenant (RLS), with bound parameters.
   */
  private async forModule(spec: ModuleSpec, user: AuthUser, projectId?: string): Promise<SecurityModuleResponse> {
    const { projects, rows, counts } = await this.db.withTenant(
      { orgId: user.orgId, userId: user.userId },
      async (client) => {
        const p = await client.query<ProjectAuditRow>(
          `SELECT p.id AS project_id, p.name AS project_name,
                  la.audit_id, la.finished_at AS audit_finished_at,
                  la.module_status, la.reason_code, la.reason
             FROM projects p
             LEFT JOIN LATERAL (
               SELECT a.id AS audit_id, a.finished_at,
                      m.status AS module_status, m.reason_code, m.reason
                 FROM audits a
                 JOIN audit_modules m ON m.audit_id = a.id AND m.module_id = $2
                WHERE a.project_id = p.id AND a.status = ANY($3::text[])
                ORDER BY a.finished_at DESC NULLS LAST, a.created_at DESC
                LIMIT 1
             ) la ON true
            WHERE p.archived_at IS NULL AND ($1::uuid IS NULL OR p.id = $1::uuid)
            ORDER BY lower(p.name), p.id`,
          [projectId ?? null, spec.moduleId, [...TERMINAL_AUDIT_STATUSES]],
        );

        const auditIds = p.rows.map((r) => r.audit_id).filter((x): x is string => x !== null);
        let found: FindingRow[] = [];
        let counts: SeverityCountRow[] = [];
        if (auditIds.length > 0) {
          const c = await client.query<SeverityCountRow>(SEVERITY_COUNTS_SQL, [spec.moduleId, auditIds]);
          counts = c.rows;
          const f = await client.query<FindingRow>(cappedFindingsSql(MAX_FINDINGS), [spec.moduleId, auditIds]);
          found = f.rows;
        }
        return { projects: p.rows, rows: found, counts };
      },
    );

    // A specific project that RLS hides (other org) or that does not exist looks the same.
    if (projectId !== undefined && projects.length === 0) throw new NotFoundException('Project not found');

    const mapped = toFindingDtos(rows);
    if (mapped.violations > 0) {
      // Counter only: never the offending values.
      this.logger.warn(`module ${spec.moduleId} response: ${mapped.violations} value(s) scrubbed`);
    }
    const byAudit = new Map<string, FindingDto[]>();
    for (const f of mapped.findings) {
      const list = byAudit.get(f.auditId) ?? [];
      list.push(f);
      byAudit.set(f.auditId, list);
    }

    const summaries = summariesFromCounts(counts);
    return { moduleId: spec.moduleId, projects: projects.map((r) => toProjectDto(spec, r, byAudit, summaries)) };
  }
}

function toProjectDto(
  spec: ModuleSpec,
  r: ProjectAuditRow,
  byAudit: Map<string, FindingDto[]>,
  summaries: Map<string, SecurityModuleProjectDto['summary']>,
): SecurityModuleProjectDto {
  const base = { projectId: r.project_id, projectName: r.project_name };
  if (r.audit_id === null || r.module_status === undefined) {
    return {
      ...base,
      auditId: null,
      auditFinishedAt: null,
      checks: [noAuditCheck(spec)],
      findings: [],
      groups: [],
      summary: summarize([]),
    };
  }
  const findings = byAudit.get(r.audit_id) ?? [];
  const summary = summaries.get(r.audit_id) ?? summarize([]);
  return {
    ...base,
    auditId: r.audit_id,
    auditFinishedAt: r.audit_finished_at ? r.audit_finished_at.toISOString() : null,
    checks: [
      deriveModuleCheck(
        spec,
        { module_status: r.module_status, reason_code: r.reason_code ?? null, reason: r.reason ?? null },
        summary.total,
      ),
    ],
    findings,
    groups: spec.group(findings),
    summary,
  };
}
