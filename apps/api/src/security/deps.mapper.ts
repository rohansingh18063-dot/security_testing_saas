import {
  summarizeLicenses,
  type CheckOutcome,
  type DbFreshnessDto,
  type DependenciesCheckDto,
  type DependenciesProjectDto,
  type VulnItemDto,
} from '@audit/shared';
import { NO_AUDIT_CODE, NO_AUDIT_REASON, type ModuleStateRow } from './security.mapper';

export const DEPS_MODULE_ID = '05';

/** Response cap on listed vulnerabilities; the true total is reported separately. */
export const MAX_VULN_ITEMS = 500;

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;

export const STALE_DB_REASON =
  'The vulnerability database is stale or its age is unknown, so recent advisories may be missing';

/** Row of audit_findings (module 05) as selected by DepsService; only fields the DTO needs. */
export interface VulnRow {
  id: string;
  audit_id: string;
  rule_id: string;
  title: string;
  severity: string;
  file_path: string | null;
  cwe: string[] | null;
  package_ecosystem: string | null;
  package_name: string | null;
  installed_version: string | null;
  fixed_version: string | null;
  // pg returns numeric as string
  cvss_score: string | number | null;
}

export interface EcosystemInfo {
  name: string;
  manifests: string[];
  lockfiles: string[];
  assessed: boolean;
  reasonCode: string | null;
  packageCount: number;
}

/** audit_dependencies grouped by (audit, ecosystem, relationship, licenses). */
export interface DepGroupRow {
  audit_id: string;
  ecosystem: string;
  relationship: string;
  licenses: string[];
  n: number | string;
}

export function noAuditDepsChecks(): DependenciesCheckDto[] {
  return CHECKS.map(([checkId, name]) => ({
    checkId,
    name,
    outcome: 'not_assessed' as const,
    reasonCode: NO_AUDIT_CODE,
    reason: NO_AUDIT_REASON,
  }));
}

const CHECKS = [
  ['dependency_inventory', 'Dependency inventory'],
  ['known_vulnerabilities', 'Known vulnerabilities'],
  ['licenses', 'Licenses'],
  ['lockfiles', 'Lockfiles'],
] as const;

/** Defensive read of the stored jsonb (written by the worker, validated at ingest, but never trusted). */
export function parseEcosystems(raw: unknown): EcosystemInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: EcosystemInfo[] = [];
  for (const e of raw) {
    if (typeof e !== 'object' || e === null) continue;
    const o = e as Record<string, unknown>;
    if (typeof o.name !== 'string') continue;
    const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    out.push({
      name: o.name,
      manifests: strs(o.manifests),
      lockfiles: strs(o.lockfiles),
      assessed: o.assessed === true,
      reasonCode: typeof o.reasonCode === 'string' ? o.reasonCode : null,
      packageCount: typeof o.packageCount === 'number' ? o.packageCount : 0,
    });
  }
  return out;
}

/** Ecosystems whose versions could not be resolved: no lockfile, or Trivy gave no result for them. */
export function unassessedEcosystems(ecosystems: EcosystemInfo[]): string[] {
  return ecosystems.filter((e) => !e.assessed || e.lockfiles.length === 0).map((e) => e.name);
}

export interface InventoryTotals {
  total: number;
  direct: number;
  byEcosystem: Record<string, number>;
}

export function inventoryFromGroups(groups: DepGroupRow[]): InventoryTotals {
  const byEcosystem: Record<string, number> = {};
  let total = 0;
  let direct = 0;
  for (const g of groups) {
    const n = Number(g.n);
    total += n;
    if (g.relationship === 'direct') direct += n;
    byEcosystem[g.ecosystem] = (byEcosystem[g.ecosystem] ?? 0) + n;
  }
  return { total, direct, byEcosystem };
}

/** Licence summary over the groups; each group stands for n packages sharing the same licence list. */
export function licensesFromGroups(groups: DepGroupRow[]): DependenciesProjectDto['licenses'] {
  const pkgs: { licenses: string[] }[] = [];
  for (const g of groups) {
    const n = Number(g.n);
    for (let i = 0; i < n; i++) pkgs.push({ licenses: g.licenses ?? [] });
  }
  return summarizeLicenses(pkgs);
}

export function toVulnItem(r: VulnRow): VulnItemDto {
  return {
    id: r.id,
    advisoryId: r.rule_id,
    title: r.title,
    severity: r.severity as VulnItemDto['severity'],
    ecosystem: r.package_ecosystem ?? '',
    name: r.package_name ?? '',
    installedVersion: r.installed_version ?? '',
    fixedVersion: r.fixed_version,
    file: r.file_path,
    cwe: r.cwe ?? [],
    cvssScore: r.cvss_score === null || r.cvss_score === undefined ? null : Number(r.cvss_score),
  };
}

export function severityCounts(rows: { severity: string; n: number | string }[]): { total: number; bySeverity: Record<string, number> } {
  const bySeverity: Record<string, number> = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  let total = 0;
  for (const r of rows) {
    const n = Number(r.n);
    bySeverity[r.severity] = (bySeverity[r.severity] ?? 0) + n;
    total += n;
  }
  return { total, bySeverity };
}

export function dbDto(
  scan: { db_updated_at: Date | null; db_downloaded_at: Date | null },
  fresh: { ageDays: number | null; level: DbFreshnessDto['level'] },
): DbFreshnessDto {
  return {
    updatedAt: scan.db_updated_at ? scan.db_updated_at.toISOString() : null,
    downloadedAt: scan.db_downloaded_at ? scan.db_downloaded_at.toISOString() : null,
    ageDays: fresh.ageDays,
    level: fresh.level,
  };
}

export interface DepsCheckInput {
  module: ModuleStateRow;
  ecosystems: EcosystemInfo[];
  packageCount: number;
  vulnCount: number;
  db: DbFreshnessDto | null;
  licenses: DependenciesProjectDto['licenses'];
}

/** Module-level terminal states that apply to every check the same way. */
function moduleWide(m: ModuleStateRow): { outcome: CheckOutcome; reasonCode: string | null; reason: string | null } | null {
  if (m.module_status === 'error' || m.module_status === 'not_applicable') {
    return { outcome: m.module_status, reasonCode: m.reason_code, reason: m.reason };
  }
  if (m.module_status !== 'completed' && m.module_status !== 'not_assessed') {
    // skipped / cancelled / pending / running: no verdict was produced.
    return {
      outcome: 'not_assessed',
      reasonCode: m.reason_code,
      reason: m.reason ?? 'The dependency check did not complete for this audit',
    };
  }
  return null;
}

/**
 * The four Dependencies checks. Honesty rules: nothing is 'passed' unless it was assessed, a
 * missing lockfile is never silent, and a clean vulnerability result is annotated when the
 * database is stale or its age is unknown.
 */
export function deriveDepsChecks(i: DepsCheckInput): DependenciesCheckDto[] {
  const wide = moduleWide(i.module);
  const missing = unassessedEcosystems(i.ecosystems);
  const lockReason = `No lockfile found for: ${missing.join(', ')}. Exact versions cannot be resolved without one`;
  const noLock = missing.length > 0;
  const moduleReason = i.module.reason ?? 'No packages were inventoried';

  // lockfiles
  let lockfiles: DependenciesCheckDto;
  if (wide) lockfiles = { checkId: 'lockfiles', name: 'Lockfiles', ...wide };
  else if (noLock) {
    lockfiles = { checkId: 'lockfiles', name: 'Lockfiles', outcome: 'not_assessed', reasonCode: 'no_lockfile', reason: lockReason };
  } else if (i.ecosystems.length === 0) {
    // Completed/not_assessed with no stored scan context: do not claim anything.
    lockfiles = {
      checkId: 'lockfiles',
      name: 'Lockfiles',
      outcome: 'not_assessed',
      reasonCode: i.module.reason_code,
      reason: i.module.reason ?? 'Scan context is not available',
    };
  } else {
    lockfiles = { checkId: 'lockfiles', name: 'Lockfiles', outcome: 'passed', reasonCode: null, reason: null };
  }

  // dependency_inventory
  let inventory: DependenciesCheckDto;
  if (wide) inventory = { checkId: 'dependency_inventory', name: 'Dependency inventory', ...wide };
  else if (noLock) {
    inventory = {
      checkId: 'dependency_inventory',
      name: 'Dependency inventory',
      outcome: 'not_assessed',
      reasonCode: 'no_lockfile',
      reason: lockReason,
    };
  } else if (i.packageCount > 0) {
    inventory = { checkId: 'dependency_inventory', name: 'Dependency inventory', outcome: 'passed', reasonCode: null, reason: null };
  } else {
    inventory = {
      checkId: 'dependency_inventory',
      name: 'Dependency inventory',
      outcome: 'not_assessed',
      reasonCode: i.module.reason_code,
      reason: moduleReason,
    };
  }

  // known_vulnerabilities
  let vulns: DependenciesCheckDto;
  if (i.module.module_status === 'error' || i.module.module_status === 'not_applicable') {
    vulns = { checkId: 'known_vulnerabilities', name: 'Known vulnerabilities', ...wide! };
  } else if (i.vulnCount > 0) {
    // Findings are facts about the assessed packages even when other ecosystems were not assessed.
    vulns = {
      checkId: 'known_vulnerabilities',
      name: 'Known vulnerabilities',
      outcome: 'failed',
      reasonCode: noLock ? 'no_lockfile' : null,
      reason: noLock ? `Only part of the project was assessed. ${lockReason}` : null,
    };
  } else if (wide) {
    vulns = { checkId: 'known_vulnerabilities', name: 'Known vulnerabilities', ...wide };
  } else if (i.module.module_status === 'completed') {
    vulns = { checkId: 'known_vulnerabilities', name: 'Known vulnerabilities', outcome: 'passed', reasonCode: null, reason: null };
  } else {
    // not_assessed with no findings: nothing may be implied about the unassessed packages.
    vulns = {
      checkId: 'known_vulnerabilities',
      name: 'Known vulnerabilities',
      outcome: 'not_assessed',
      reasonCode: i.module.reason_code ?? (noLock ? 'no_lockfile' : null),
      reason: i.module.reason ?? (noLock ? lockReason : null),
    };
  }
  if (
    (vulns.outcome === 'passed' || vulns.outcome === 'failed') &&
    i.db !== null &&
    (i.db.level === 'stale' || i.db.level === 'unknown')
  ) {
    vulns = {
      ...vulns,
      reasonCode: vulns.reasonCode ?? 'vuln_db_stale',
      reason: vulns.reason ? `${vulns.reason}. ${STALE_DB_REASON}` : STALE_DB_REASON,
    };
  }

  // licenses: informational summary, not legal advice; 'passed' only means it was produced.
  let licenses: DependenciesCheckDto;
  if (wide) licenses = { checkId: 'licenses', name: 'Licenses', ...wide };
  else if (i.packageCount === 0) {
    licenses = { checkId: 'licenses', name: 'Licenses', outcome: 'not_assessed', reasonCode: i.module.reason_code, reason: moduleReason };
  } else {
    const l = i.licenses;
    licenses = {
      checkId: 'licenses',
      name: 'Licenses',
      outcome: 'passed',
      reasonCode: null,
      reason: `${l.copyleftCount} package(s) under copyleft licenses, ${l.unknownCount} with unknown license. Summary only, not legal advice`,
    };
  }

  // Fixed output order: same as the contract list.
  return [inventory, vulns, licenses, lockfiles];
}
