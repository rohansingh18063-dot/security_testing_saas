import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ACTIVE_FINDING_STATUSES,
  IMPLEMENTED_MODULES,
  STANDARDS,
  STANDARDS_DISCLAIMER,
  TERMINAL_AUDIT_STATUSES,
  mergeStandardsViews,
  standardsView,
  type StandardKey,
  type StandardsView,
  type StandardsViewResponse,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';

/** Active findings counted per project. Beyond this the response says findingsTruncated instead of guessing. */
export const MAX_FINDINGS_PER_PROJECT = 20_000;

interface ProjectAuditRow {
  project_id: string;
  project_name: string;
  audit_id: string | null;
  audit_finished_at: Date | null;
}

/**
 * GET /v1/security/standards. Per project: the latest terminal audit, the modules that COMPLETED in it (and are
 * implemented), and the project's still-active findings. Everything is read inside withTenant with bound
 * parameters. The result is a coverage view, not a compliance statement (see standards-views.ts).
 */
@Injectable()
export class StandardsService {
  constructor(private readonly db: DbService) {}

  async view(user: AuthUser, standard: StandardKey, projectId?: string): Promise<StandardsViewResponse> {
    const data = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const p = await client.query<ProjectAuditRow>(
        `SELECT p.id AS project_id, p.name AS project_name, la.audit_id, la.finished_at AS audit_finished_at
           FROM projects p
           LEFT JOIN LATERAL (
             SELECT a.id AS audit_id, a.finished_at
               FROM audits a
              WHERE a.project_id = p.id AND a.status = ANY($2::text[])
              ORDER BY a.finished_at DESC NULLS LAST, a.created_at DESC
              LIMIT 1
           ) la ON true
          WHERE p.archived_at IS NULL AND ($1::uuid IS NULL OR p.id = $1::uuid)
          ORDER BY lower(p.name), p.id`,
        [projectId ?? null, [...TERMINAL_AUDIT_STATUSES]],
      );
      const auditIds = p.rows.map((r) => r.audit_id).filter((x): x is string => x !== null);
      const projectIds = p.rows.map((r) => r.project_id);

      const completed = new Map<string, Set<string>>();
      if (auditIds.length > 0) {
        const m = await client.query<{ audit_id: string; module_id: string }>(
          `SELECT audit_id, module_id FROM audit_modules
            WHERE audit_id = ANY($1::uuid[]) AND status = 'completed'`,
          [auditIds],
        );
        for (const r of m.rows) {
          const s = completed.get(r.audit_id) ?? new Set<string>();
          s.add(r.module_id);
          completed.set(r.audit_id, s);
        }
      }

      const byProject = new Map<string, { cwe: string[]; severity: string }[]>();
      if (projectIds.length > 0) {
        // Window function: at most cap + 1 rows per project (the extra one only proves truncation).
        const f = await client.query<{ project_id: string; cwe: string[] | null; severity: string }>(
          `SELECT project_id, cwe, severity FROM (
             SELECT project_id, cwe, severity,
                    row_number() OVER (PARTITION BY project_id ORDER BY id) AS rn
               FROM findings
              WHERE project_id = ANY($1::uuid[]) AND status = ANY($2::text[])
           ) x WHERE rn <= $3::int`,
          [projectIds, [...ACTIVE_FINDING_STATUSES], MAX_FINDINGS_PER_PROJECT + 1],
        );
        for (const r of f.rows) {
          const list = byProject.get(r.project_id) ?? [];
          list.push({ cwe: r.cwe ?? [], severity: r.severity });
          byProject.set(r.project_id, list);
        }
      }
      return { projects: p.rows, completed, byProject };
    });

    // A project filter that matches nothing (other org, archived, missing) looks the same: 404.
    if (projectId !== undefined && data.projects.length === 0) throw new NotFoundException('Project not found');

    const implemented = new Set<string>(IMPLEMENTED_MODULES);
    const views: StandardsView[] = [];
    let oldestMs: number | null = null;
    let withoutAudit = 0;
    let truncatedAny = false;
    for (const r of data.projects) {
      if (r.audit_id === null) {
        withoutAudit++;
        continue;
      }
      // Only modules that completed AND are implemented count as having looked at anything.
      const assessed = [...(data.completed.get(r.audit_id) ?? [])].filter((id) => implemented.has(id));
      const all = data.byProject.get(r.project_id) ?? [];
      const truncated = all.length > MAX_FINDINGS_PER_PROJECT;
      truncatedAny ||= truncated;
      views.push(standardsView(standard, assessed, truncated ? all.slice(0, MAX_FINDINGS_PER_PROJECT) : all));
      if (r.audit_finished_at) {
        const t = r.audit_finished_at.getTime();
        oldestMs = oldestMs === null ? t : Math.min(oldestMs, t);
      }
    }

    // No project with a finished audit: an empty answer (asOf null), never an all-clear.
    const merged = mergeStandardsViews(views);
    return {
      standard,
      standardName: STANDARDS[standard].name,
      projectId: projectId ?? null,
      asOf: views.length === 0 || oldestMs === null ? null : new Date(oldestMs).toISOString(),
      categories: merged.categories,
      projectsIncluded: views.length,
      projectsWithoutAudit: withoutAudit,
      findingsTruncated: truncatedAny,
      disclaimer: STANDARDS_DISCLAIMER,
    };
  }
}
