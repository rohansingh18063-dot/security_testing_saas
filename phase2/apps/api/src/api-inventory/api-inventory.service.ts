import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  MAX_API_ENDPOINTS,
  MAX_DB_ENTITIES,
  MAX_DB_RELATIONS,
  TERMINAL_AUDIT_STATUSES,
  type ApiInventoryModuleResponse,
  type ApiInventoryProjectDto,
  type DbSchemaModuleResponse,
  type DbSchemaProjectDto,
  type FindingDto,
  type ModuleCheckDto,
  type SecurityModuleProjectDto,
} from '@audit/shared';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import {
  NO_AUDIT_CODE,
  NO_AUDIT_REASON,
  cappedFindingsSql,
  SEVERITY_COUNTS_SQL,
  summariesFromCounts,
  summarize,
  toFindingDtos,
  type FindingRow,
  type ModuleStateRow,
  type SeverityCountRow,
} from '../security-modules/security-modules.mapper';
import {
  API_DISCOVERY_SPEC,
  DB_STATIC_SPEC,
  NO_ROUTES_REASON,
  NO_SCHEMA_REASON,
  deriveInventoryCheck,
  num,
  toEndpointDto,
  toEntityDto,
  toRelationDto,
  type EndpointRow,
  type EntityRow,
  type FrameworkCountRow,
  type RelationRow,
  type ScrubStats,
  type SourceCountRow,
} from './api-inventory.mapper';
import type { ModuleSpec } from '../security-modules/security-modules.mapper';

interface ProjectAuditRow extends Partial<ModuleStateRow> {
  project_id: string;
  project_name: string;
  audit_id: string | null;
  audit_finished_at: Date | null;
}

// Findings listed per audit (counts stay exact, as on the other security pages).
const MAX_FINDINGS = 5000;
// Items listed per audit. With one project selected the whole capped inventory is returned; across all projects
// the list is shorter so one response cannot carry projects x 5000 rows. `total` is always the true stored count.
const LIST_CAP_ONE_PROJECT = { endpoints: MAX_API_ENDPOINTS, entities: MAX_DB_ENTITIES, relations: MAX_DB_RELATIONS };
const LIST_CAP_ALL_PROJECTS = { endpoints: 500, entities: 200, relations: 1000 };

/**
 * Public (session) reads for modules 03 and 04. Same derivation as SecurityModulesService: per project, the latest
 * terminal audit that has a row for the module; tenant data only through withTenant (RLS), bound parameters only.
 * All stored text is hostile repo text: it is returned as data and rendered as text by the web; the generic scrubber
 * is applied as a defence in depth and only a counter is logged.
 */
@Injectable()
export class ApiInventoryService {
  private readonly logger = new Logger(ApiInventoryService.name);

  constructor(private readonly db: DbService) {}

  /** GET /v1/security/api-inventory */
  async apiInventory(user: AuthUser, projectId?: string): Promise<ApiInventoryModuleResponse> {
    const spec = API_DISCOVERY_SPEC;
    const caps = projectId ? LIST_CAP_ONE_PROJECT : LIST_CAP_ALL_PROJECTS;
    const stats: ScrubStats = { scrubbed: 0 };

    const data = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const base = await this.loadBase(client, spec, projectId);
      const ids = base.projects.map((r) => r.audit_id).filter((x): x is string => x !== null);
      let rows: EndpointRow[] = [];
      let fw: FrameworkCountRow[] = [];
      if (ids.length > 0) {
        // Capped per audit with a window function, same technique as cappedFindingsSql.
        const e = await client.query<EndpointRow>(
          `SELECT id, audit_id, method, path, framework, file_path, line, auth, params
             FROM (SELECT id, audit_id, method, path, framework, file_path, line, auth, params,
                          row_number() OVER (PARTITION BY audit_id ORDER BY file_path, line, method, path) AS rn
                     FROM api_endpoints
                    WHERE audit_id = ANY($1::uuid[])) capped
            WHERE rn <= $2::int
            ORDER BY audit_id, file_path, line, method, path`,
          [ids, caps.endpoints],
        );
        rows = e.rows;
        const f = await client.query<FrameworkCountRow>(
          `SELECT audit_id, framework, count(*)::int AS n
             FROM api_endpoints WHERE audit_id = ANY($1::uuid[])
            GROUP BY audit_id, framework ORDER BY audit_id, framework`,
          [ids],
        );
        fw = f.rows;
      }
      return { ...base, rows, fw };
    });

    this.requireProject(projectId, data.projects.length);
    const findings = this.groupFindings(spec, data.findingRows);
    const summaries = summariesFromCounts(data.counts);

    const listed = new Map<string, ReturnType<typeof toEndpointDto>[]>();
    for (const r of data.rows) {
      const list = listed.get(r.audit_id) ?? [];
      list.push(toEndpointDto(r, stats));
      listed.set(r.audit_id, list);
    }
    const totals = new Map<string, number>();
    const frameworks = new Map<string, string[]>();
    for (const r of data.fw) {
      totals.set(r.audit_id, (totals.get(r.audit_id) ?? 0) + num(r.n));
      const l = frameworks.get(r.audit_id) ?? [];
      l.push(r.framework);
      frameworks.set(r.audit_id, l);
    }

    const projects: ApiInventoryProjectDto[] = data.projects.map((r) => {
      const common = this.projectBase(spec, r, findings, summaries, totals.get(r.audit_id ?? '') ?? 0, NO_ROUTES_REASON);
      const total = r.audit_id ? (totals.get(r.audit_id) ?? 0) : 0;
      const endpoints = r.audit_id ? (listed.get(r.audit_id) ?? []) : [];
      return {
        ...common,
        inventory: {
          auditId: r.audit_id,
          endpoints,
          total,
          // The ingest cap silently cut the list when the audit holds exactly the cap (the worker's own
          // 'truncated' flag is not stored by migration 0018), so reaching it is reported as "may be incomplete".
          truncated: total > endpoints.length || total >= MAX_API_ENDPOINTS,
          frameworks: frameworks.get(r.audit_id ?? '') ?? [],
        },
      };
    });
    this.logScrub(spec, stats);
    return { moduleId: '03', projects };
  }

  /** GET /v1/security/database */
  async database(user: AuthUser, projectId?: string): Promise<DbSchemaModuleResponse> {
    const spec = DB_STATIC_SPEC;
    const caps = projectId ? LIST_CAP_ONE_PROJECT : LIST_CAP_ALL_PROJECTS;
    const stats: ScrubStats = { scrubbed: 0 };

    const data = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const base = await this.loadBase(client, spec, projectId);
      const ids = base.projects.map((r) => r.audit_id).filter((x): x is string => x !== null);
      let entities: EntityRow[] = [];
      let relations: RelationRow[] = [];
      let sources: SourceCountRow[] = [];
      if (ids.length > 0) {
        const e = await client.query<EntityRow>(
          `SELECT audit_id, name, kind, source, columns, file_path
             FROM (SELECT audit_id, name, kind, source, columns, file_path,
                          row_number() OVER (PARTITION BY audit_id ORDER BY name, file_path) AS rn
                     FROM db_entities
                    WHERE audit_id = ANY($1::uuid[])) capped
            WHERE rn <= $2::int
            ORDER BY audit_id, name, file_path`,
          [ids, caps.entities],
        );
        entities = e.rows;
        const r = await client.query<RelationRow>(
          `SELECT audit_id, from_name, to_name, via
             FROM (SELECT audit_id, from_name, to_name, via,
                          row_number() OVER (PARTITION BY audit_id ORDER BY from_name, to_name, via NULLS FIRST) AS rn
                     FROM db_relations
                    WHERE audit_id = ANY($1::uuid[])) capped
            WHERE rn <= $2::int
            ORDER BY audit_id, from_name, to_name, via NULLS FIRST`,
          [ids, caps.relations],
        );
        relations = r.rows;
        const s = await client.query<SourceCountRow>(
          `SELECT audit_id, source, count(*)::int AS n
             FROM db_entities WHERE audit_id = ANY($1::uuid[])
            GROUP BY audit_id, source ORDER BY audit_id, source`,
          [ids],
        );
        sources = s.rows;
      }
      return { ...base, entities, relations, sources };
    });

    this.requireProject(projectId, data.projects.length);
    const findings = this.groupFindings(spec, data.findingRows);
    const summaries = summariesFromCounts(data.counts);

    const ents = new Map<string, ReturnType<typeof toEntityDto>[]>();
    for (const r of data.entities) {
      const l = ents.get(r.audit_id) ?? [];
      l.push(toEntityDto(r, stats));
      ents.set(r.audit_id, l);
    }
    const rels = new Map<string, ReturnType<typeof toRelationDto>[]>();
    for (const r of data.relations) {
      const l = rels.get(r.audit_id) ?? [];
      l.push(toRelationDto(r, stats));
      rels.set(r.audit_id, l);
    }
    const totals = new Map<string, number>();
    const sourceKeys = new Map<string, string[]>();
    for (const r of data.sources) {
      totals.set(r.audit_id, (totals.get(r.audit_id) ?? 0) + num(r.n));
      const l = sourceKeys.get(r.audit_id) ?? [];
      l.push(r.source);
      sourceKeys.set(r.audit_id, l);
    }

    const projects: DbSchemaProjectDto[] = data.projects.map((r) => {
      const total = r.audit_id ? (totals.get(r.audit_id) ?? 0) : 0;
      const entities = r.audit_id ? (ents.get(r.audit_id) ?? []) : [];
      const relations = r.audit_id ? (rels.get(r.audit_id) ?? []) : [];
      return {
        ...this.projectBase(spec, r, findings, summaries, total, NO_SCHEMA_REASON),
        schema: {
          auditId: r.audit_id,
          entities,
          relations,
          sources: sourceKeys.get(r.audit_id ?? '') ?? [],
          // Same reasoning as the API inventory: the cap itself may have cut the data, and it is not recorded.
          truncated: total > entities.length || total >= MAX_DB_ENTITIES || relations.length >= MAX_DB_RELATIONS,
        },
      };
    });
    this.logScrub(spec, stats);
    return { moduleId: '04', projects };
  }

  // ---------------------------------------------------------------- shared helpers

  /** Latest terminal audit per project that has a row for the module, plus finding counts and capped findings. */
  private async loadBase(client: PoolClient, spec: ModuleSpec, projectId?: string) {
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
    const ids = p.rows.map((r) => r.audit_id).filter((x): x is string => x !== null);
    let findingRows: FindingRow[] = [];
    let counts: SeverityCountRow[] = [];
    if (ids.length > 0) {
      counts = (await client.query<SeverityCountRow>(SEVERITY_COUNTS_SQL, [spec.moduleId, ids])).rows;
      findingRows = (await client.query<FindingRow>(cappedFindingsSql(MAX_FINDINGS), [spec.moduleId, ids])).rows;
    }
    return { projects: p.rows, findingRows, counts };
  }

  /** A specific project that RLS hides (other org) or that does not exist looks the same: 404. */
  private requireProject(projectId: string | undefined, found: number): void {
    if (projectId !== undefined && found === 0) throw new NotFoundException('Project not found');
  }

  private groupFindings(spec: ModuleSpec, rows: FindingRow[]): Map<string, FindingDto[]> {
    const mapped = toFindingDtos(rows);
    if (mapped.violations > 0) {
      this.logger.warn(`module ${spec.moduleId} response: ${mapped.violations} finding value(s) scrubbed`); // counter only
    }
    const byAudit = new Map<string, FindingDto[]>();
    for (const f of mapped.findings) {
      const l = byAudit.get(f.auditId) ?? [];
      l.push(f);
      byAudit.set(f.auditId, l);
    }
    return byAudit;
  }

  private logScrub(spec: ModuleSpec, stats: ScrubStats): void {
    if (stats.scrubbed > 0) this.logger.warn(`module ${spec.moduleId} response: ${stats.scrubbed} text value(s) scrubbed`);
  }

  private projectBase(
    spec: ModuleSpec,
    r: ProjectAuditRow,
    byAudit: Map<string, FindingDto[]>,
    summaries: Map<string, SecurityModuleProjectDto['summary']>,
    itemCount: number,
    emptyReason: string,
  ): SecurityModuleProjectDto {
    const base = { projectId: r.project_id, projectName: r.project_name };
    if (r.audit_id === null || r.module_status === undefined) {
      const check: ModuleCheckDto = {
        checkId: spec.checkId,
        name: spec.checkName,
        outcome: 'not_assessed',
        reasonCode: NO_AUDIT_CODE,
        reason: NO_AUDIT_REASON,
      };
      return { ...base, auditId: null, auditFinishedAt: null, checks: [check], findings: [], groups: [], summary: summarize([]) };
    }
    const findings = byAudit.get(r.audit_id) ?? [];
    const summary = summaries.get(r.audit_id) ?? summarize([]);
    return {
      ...base,
      auditId: r.audit_id,
      auditFinishedAt: r.audit_finished_at ? r.audit_finished_at.toISOString() : null,
      checks: [
        deriveInventoryCheck(
          spec,
          { module_status: r.module_status, reason_code: r.reason_code ?? null, reason: r.reason ?? null },
          summary.total,
          itemCount,
          emptyReason,
        ),
      ],
      findings,
      groups: spec.group(findings),
      summary,
    };
  }
}
