import { containsLikelySecret, type FindingDetailDto, type FindingEventDto, type FindingSummaryDto } from '@audit/shared';
import type { EventRow, FindingRow, OccurrenceRow } from './findings-engine.types';

const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

/** Severity ordering used by every list query (kept in SQL; same order). */
export const SEVERITY_ORDER_SQL = `CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2
    WHEN 'low' THEN 3 ELSE 4 END`;

function standardsOf(v: unknown): { owaspTop10: string[] } {
  const o = (v ?? {}) as { owaspTop10?: unknown };
  return { owaspTop10: Array.isArray(o.owaspTop10) ? o.owaspTop10.filter((x): x is string => typeof x === 'string') : [] };
}

/**
 * Defence in depth for Secrets: the database already rejects secret-looking titles (0008) and
 * evidence is never part of these DTOs, but a title that still looks like a credential is replaced
 * by the rule id on output.
 */
function safeTitle(row: FindingRow): string {
  return row.module_id === '06' && containsLikelySecret(row.title) ? row.rule_id : row.title;
}

export function toSummary(row: FindingRow): FindingSummaryDto {
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    moduleId: row.module_id,
    ruleId: row.rule_id,
    title: safeTitle(row),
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

export function toEvent(e: EventRow): FindingEventDto {
  return {
    id: String(e.id),
    type: e.type,
    actorUserId: e.actor_user_id,
    justification: e.justification,
    payload: e.payload && typeof e.payload === 'object' && !Array.isArray(e.payload) ? (e.payload as Record<string, unknown>) : {},
    createdAt: iso(e.created_at),
  };
}

export function toDetail(row: FindingRow, occurrences: OccurrenceRow[], events: EventRow[]): FindingDetailDto {
  return {
    ...toSummary(row),
    description: row.module_id === '06' && row.description && containsLikelySecret(row.description) ? null : row.description,
    severityBasis: row.severity_basis as FindingDetailDto['severityBasis'],
    cwe: row.cwe ?? [],
    package:
      row.package_name && row.package_ecosystem
        ? {
            ecosystem: row.package_ecosystem,
            name: row.package_name,
            installedVersion: row.installed_version ?? '',
            fixedVersion: row.fixed_version,
          }
        : null,
    occurrences: occurrences.map((o) => ({
      auditId: o.audit_id,
      filePath: o.file_path,
      line: o.line,
      detectedAt: iso(o.detected_at),
    })),
    events: events.map(toEvent),
    reopenCount: row.reopen_count,
    acceptedUntil: row.accepted_until ? iso(row.accepted_until) : null,
  };
}
