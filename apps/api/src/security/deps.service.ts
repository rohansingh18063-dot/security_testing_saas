import { Injectable, NotFoundException } from '@nestjs/common';
import {
  TERMINAL_AUDIT_STATUSES,
  buildUpgradePlan,
  dbFreshness,
  summarizeLicenses,
  type DependenciesListResponse,
  type DependenciesProjectDto,
  type SecurityDependenciesResponse,
  type Severity,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import {
  DEPS_MODULE_ID,
  MAX_VULN_ITEMS,
  dbDto,
  deriveDepsChecks,
  inventoryFromGroups,
  licensesFromGroups,
  noAuditDepsChecks,
  parseEcosystems,
  severityCounts,
  toVulnItem,
  type DepGroupRow,
  type VulnRow,
} from './deps.mapper';
import type { ModuleStateRow } from './security.mapper';

interface ProjectAuditRow extends Partial<ModuleStateRow> {
  project_id: string;
  project_name: string;
  audit_id: string | null;
  audit_finished_at: Date | null;
}

interface ScanRow {
  audit_id: string;
  db_updated_at: Date | null;
  db_downloaded_at: Date | null;
  ecosystems: unknown;
}

interface ArtifactRow {
  audit_id: string;
  size_bytes: string | number;
  sha256_hex: string;
}

interface SeverityCountRow {
  audit_id: string;
  severity: string;
  n: number | string;
}

// Upper bound of vulnerability rows read for the upgrade plan (ingest allows 20000 packages).
const MAX_PLAN_ROWS = 20000;

/** SQL severity order, same as the secrets list. */
const VULN_ORDER = `CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2
    WHEN 'low' THEN 3 ELSE 4 END, f.cvss_score DESC NULLS LAST, f.package_name NULLS LAST, f.id`;

const VULN_ORDER_PLAIN = VULN_ORDER.split('f.').join('');

/** Escapes LIKE metacharacters so user text is matched literally (used with ESCAPE '\'). */
export function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, '\\$&');
}

@Injectable()
export class DepsService {
  constructor(private readonly db: DbService) {}

  /**
   * GET /v1/security/dependencies. Per project: the latest terminal audit that has a module 05
   * row. Tenant data is read only through withTenant (RLS), with bound parameters. Package names
   * and findings are never logged.
   */
  async dependencies(user: AuthUser, projectId?: string): Promise<SecurityDependenciesResponse> {
    const now = new Date().toISOString();
    const data = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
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
        [projectId ?? null, DEPS_MODULE_ID, [...TERMINAL_AUDIT_STATUSES]],
      );

      const auditIds = p.rows.map((r) => r.audit_id).filter((x): x is string => x !== null);
      const empty = {
        scans: [] as ScanRow[],
        groups: [] as DepGroupRow[],
        sevCounts: [] as SeverityCountRow[],
        vulns: [] as VulnRow[],
        artifacts: [] as ArtifactRow[],
      };
      if (auditIds.length === 0) return { projects: p.rows, ...empty };

      const scans = await client.query<ScanRow>(
        `SELECT audit_id, db_updated_at, db_downloaded_at, ecosystems
           FROM audit_dependency_scans WHERE audit_id = ANY($1::uuid[])`,
        [auditIds],
      );
      // Aggregates only: the package list itself is served by the paged endpoint.
      const groups = await client.query<DepGroupRow>(
        `SELECT audit_id, ecosystem, relationship, licenses, count(*)::int AS n
           FROM audit_dependencies WHERE audit_id = ANY($1::uuid[])
          GROUP BY audit_id, ecosystem, relationship, licenses`,
        [auditIds],
      );
      const sevCounts = await client.query<SeverityCountRow>(
        `SELECT audit_id, severity, count(*)::int AS n
           FROM audit_findings WHERE module_id = $2 AND audit_id = ANY($1::uuid[])
          GROUP BY audit_id, severity`,
        [auditIds, DEPS_MODULE_ID],
      );
      // Capped PER AUDIT (row_number), not across all projects; counts above are the truth for totals.
      const vulns = await client.query<VulnRow>(
        `SELECT id, audit_id, rule_id, title, severity, file_path, cwe,
                package_ecosystem, package_name, installed_version, fixed_version, cvss_score
           FROM (SELECT f.id, f.audit_id, f.rule_id, f.title, f.severity, f.file_path, f.cwe,
                        f.package_ecosystem, f.package_name, f.installed_version, f.fixed_version, f.cvss_score,
                        row_number() OVER (PARTITION BY f.audit_id ORDER BY ${VULN_ORDER}) AS rn
                   FROM audit_findings f
                  WHERE f.module_id = $2 AND f.audit_id = ANY($1::uuid[])) capped
          WHERE rn <= ${MAX_PLAN_ROWS}
          ORDER BY ${VULN_ORDER_PLAIN}`,
        [auditIds, DEPS_MODULE_ID],
      );
      const artifacts = await client.query<ArtifactRow>(
        `SELECT audit_id, size_bytes, encode(sha256, 'hex') AS sha256_hex
           FROM audit_artifacts WHERE kind = 'sbom_cyclonedx' AND audit_id = ANY($1::uuid[])`,
        [auditIds],
      );
      return {
        projects: p.rows,
        scans: scans.rows,
        groups: groups.rows,
        sevCounts: sevCounts.rows,
        vulns: vulns.rows,
        artifacts: artifacts.rows,
      };
    });

    // A specific project that RLS hides (other org) or that does not exist looks the same.
    if (projectId !== undefined && data.projects.length === 0) throw new NotFoundException('Project not found');

    const by = <T extends { audit_id: string }>(rows: T[]): Map<string, T[]> => {
      const m = new Map<string, T[]>();
      for (const r of rows) m.set(r.audit_id, [...(m.get(r.audit_id) ?? []), r]);
      return m;
    };
    const scans = new Map(data.scans.map((s) => [s.audit_id, s]));
    const groups = by(data.groups);
    const sev = by(data.sevCounts);
    const vulns = by(data.vulns);
    const artifacts = new Map(data.artifacts.map((a) => [a.audit_id, a]));

    const projects = data.projects.map((r): DependenciesProjectDto => {
      const base = { projectId: r.project_id, projectName: r.project_name };
      if (r.audit_id === null || r.module_status === undefined) {
        return {
          ...base,
          auditId: null,
          auditFinishedAt: null,
          db: null,
          checks: noAuditDepsChecks(),
          ecosystems: [],
          inventory: { total: 0, direct: 0, byEcosystem: {} },
          vulnerabilities: { ...severityCounts([]), items: [] },
          upgradePlan: [],
          licenses: summarizeLicenses([]),
          sbom: { available: false, sizeBytes: null, sha256: null },
        };
      }
      const id = r.audit_id;
      const scan = scans.get(id);
      const ecosystems = parseEcosystems(scan?.ecosystems);
      const db = scan ? dbDto(scan, dbFreshness(scan.db_updated_at ? scan.db_updated_at.toISOString() : null, now)) : null;
      const inventory = inventoryFromGroups(groups.get(id) ?? []);
      const licenses = licensesFromGroups(groups.get(id) ?? []);
      const counts = severityCounts(sev.get(id) ?? []);
      const rows = vulns.get(id) ?? [];
      const art = artifacts.get(id);

      return {
        ...base,
        auditId: id,
        auditFinishedAt: r.audit_finished_at ? r.audit_finished_at.toISOString() : null,
        db,
        checks: deriveDepsChecks({
          module: { module_status: r.module_status, reason_code: r.reason_code ?? null, reason: r.reason ?? null },
          ecosystems,
          packageCount: inventory.total,
          vulnCount: counts.total,
          db,
          licenses,
        }),
        ecosystems,
        inventory,
        // total/bySeverity come from the aggregate; items are capped.
        vulnerabilities: { ...counts, items: rows.slice(0, MAX_VULN_ITEMS).map(toVulnItem) },
        upgradePlan: buildUpgradePlan(
          rows
            .filter((v) => v.package_name !== null && v.installed_version !== null)
            .map((v) => ({
              ruleId: v.rule_id,
              severity: v.severity as Severity,
              package: {
                ecosystem: v.package_ecosystem ?? '',
                name: v.package_name as string,
                installedVersion: v.installed_version as string,
                fixedVersion: v.fixed_version,
              },
            })),
        ),
        licenses,
        sbom: art
          ? { available: true, sizeBytes: Number(art.size_bytes), sha256: art.sha256_hex }
          : { available: false, sizeBytes: null, sha256: null },
      };
    });
    return { projects };
  }

  /** GET /v1/audits/:id/dependencies. Another org's audit is hidden by RLS: 404. */
  async list(
    user: AuthUser,
    auditId: string,
    p: { limit: number; offset: number; q?: string },
  ): Promise<DependenciesListResponse> {
    const pattern = p.q ? `%${escapeLike(p.q)}%` : null;
    const res = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const a = await client.query<{ id: string }>(`SELECT a.id FROM audits a WHERE a.id = $1`, [auditId]);
      if (a.rows.length === 0) return null;
      const total = await client.query<{ n: number | string }>(
        `SELECT count(*)::int AS n FROM audit_dependencies d
          WHERE d.audit_id = $1 AND ($2::text IS NULL OR d.name ILIKE $2 ESCAPE '\\')`,
        [auditId, pattern],
      );
      const rows = await client.query<{
        ecosystem: string;
        name: string;
        version: string;
        relationship: string;
        licenses: string[] | null;
        file_path: string;
      }>(
        `SELECT d.ecosystem, d.name, d.version, d.relationship, d.licenses, d.file_path
           FROM audit_dependencies d
          WHERE d.audit_id = $1 AND ($2::text IS NULL OR d.name ILIKE $2 ESCAPE '\\')
          ORDER BY d.ecosystem, lower(d.name), d.version, d.id
          LIMIT $3 OFFSET $4`,
        [auditId, pattern, p.limit, p.offset],
      );
      return { total: Number(total.rows[0]?.n ?? 0), rows: rows.rows };
    });
    if (res === null) throw new NotFoundException('Audit not found');
    return {
      total: res.total,
      packages: res.rows.map((r) => ({
        ecosystem: r.ecosystem,
        name: r.name,
        version: r.version,
        relationship: r.relationship as 'direct' | 'indirect' | 'unknown',
        licenses: r.licenses ?? [],
        file: r.file_path,
      })),
    };
  }

  /**
   * The SBOM object key, read from audit_artifacts only (never from user input). Null when the
   * audit is not visible or has no SBOM; both look the same to the caller.
   */
  async sbomObjectKey(user: AuthUser, auditId: string): Promise<string | null> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const r = await client.query<{ object_key: string }>(
        `SELECT object_key FROM audit_artifacts WHERE audit_id = $1 AND kind = 'sbom_cyclonedx'`,
        [auditId],
      );
      return r.rows[0]?.object_key ?? null;
    });
  }
}
