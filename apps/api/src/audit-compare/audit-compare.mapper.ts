import {
  COMPARE_ITEM_CAP,
  COMPARE_MODULE_ABSENT,
  MODULE_REGISTRY,
  containsLikelySecret,
  type AuditCompareCoverageChange,
  type FindingSummaryDto,
} from '@audit/shared';

/** Finding row joined with the project name (snake_case as returned by pg). */
export interface CompareFindingRow {
  id: string;
  project_id: string;
  project_name: string;
  module_id: string;
  rule_id: string;
  title: string;
  severity: string;
  confidence: string;
  status: string;
  file_path: string | null;
  line: number | null;
  first_detected_at: Date | string;
  last_detected_at: Date | string;
  standards: unknown;
}

export interface CompareModuleRow {
  audit_id: string;
  module_id: string;
  status: string;
}

const MODULE_NAMES = new Map<string, string>(MODULE_REGISTRY.map((m) => [m.id, m.name]));

const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

function standardsOf(v: unknown): { owaspTop10: string[] } {
  const o = (v ?? {}) as { owaspTop10?: unknown };
  return { owaspTop10: Array.isArray(o.owaspTop10) ? o.owaspTop10.filter((x): x is string => typeof x === 'string') : [] };
}

/** Summary DTO. Secrets findings never expose a title that looks like a credential (same rule as the findings list). */
export function toCompareFinding(row: CompareFindingRow): FindingSummaryDto {
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    moduleId: row.module_id,
    ruleId: row.rule_id,
    title: row.module_id === '06' && containsLikelySecret(row.title) ? row.rule_id : row.title,
    severity: row.severity as FindingSummaryDto['severity'],
    confidence: row.confidence as FindingSummaryDto['confidence'],
    status: row.status as FindingSummaryDto['status'],
    filePath: row.file_path,
    line: row.line,
    firstDetectedAt: iso(row.first_detected_at),
    lastDetectedAt: iso(row.last_detected_at),
    standards: standardsOf(row.standards),
  };
}

/** Queries fetch CAP + 1 rows; this cuts to the cap and reports whether anything was dropped. */
export function capList<T>(rows: T[], cap: number = COMPARE_ITEM_CAP): { items: T[]; truncated: boolean } {
  return rows.length > cap ? { items: rows.slice(0, cap), truncated: true } : { items: rows, truncated: false };
}

/** Modules whose status differs between the two audits (a module missing from one side counts as a change). */
export function toCoverageChanges(
  baseRows: CompareModuleRow[],
  headRows: CompareModuleRow[],
): AuditCompareCoverageChange[] {
  const from = new Map(baseRows.map((r) => [r.module_id, r.status]));
  const to = new Map(headRows.map((r) => [r.module_id, r.status]));
  const ids = [...new Set([...from.keys(), ...to.keys()])].sort();
  const out: AuditCompareCoverageChange[] = [];
  for (const moduleId of ids) {
    const f = from.get(moduleId) ?? COMPARE_MODULE_ABSENT;
    const t = to.get(moduleId) ?? COMPARE_MODULE_ABSENT;
    if (f === t) continue;
    out.push({ moduleId, name: MODULE_NAMES.get(moduleId) ?? moduleId, from: f, to: t });
  }
  return out;
}
