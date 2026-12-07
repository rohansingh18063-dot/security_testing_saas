import {
  MODULE_REGISTRY,
  type AuditDto,
  type AuditModuleDto,
  type AuditModuleStatus,
  type AuditPlan,
  type AuditStatus,
  type AuditSummaryDto,
} from '@audit/shared';

export interface AuditRow {
  id: string;
  project_id: string;
  snapshot_id: string;
  profile: AuditDto['profile'];
  status: AuditStatus;
  cancel_requested: boolean;
  plan: AuditPlan;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
}

export interface AuditModuleRow {
  module_id: string;
  status: AuditModuleStatus;
  reason_code: string | null;
  reason: string | null;
  attempts: number;
  started_at: Date | null;
  finished_at: Date | null;
}

export interface AuditSummaryRow {
  id: string;
  project_id: string;
  project_name: string;
  profile: AuditSummaryDto['profile'];
  status: AuditStatus;
  created_at: Date;
  finished_at: Date | null;
  // jsonb_object_agg(status, count) result; null when the audit has no module rows.
  counts: Record<string, number> | null;
}

export const AUDIT_COLUMNS = `a.id, a.project_id, a.snapshot_id, a.profile, a.status, a.cancel_requested,
  a.plan, a.created_at, a.started_at, a.finished_at`;
export const MODULE_COLUMNS = `m.module_id, m.status, m.reason_code, m.reason, m.attempts, m.started_at, m.finished_at`;

export const ALL_MODULE_STATUSES: readonly AuditModuleStatus[] = [
  'pending',
  'running',
  'completed',
  'not_assessed',
  'not_applicable',
  'error',
  'skipped',
  'cancelled',
];

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

const MODULE_NAMES = new Map<string, string>(MODULE_REGISTRY.map((m) => [m.id, m.name]));

export function toModuleDto(row: AuditModuleRow): AuditModuleDto {
  return {
    moduleId: row.module_id,
    // Fall back to the id so an unknown (future) module never breaks the page.
    name: MODULE_NAMES.get(row.module_id) ?? row.module_id,
    status: row.status,
    reasonCode: row.reason_code,
    reason: row.reason,
    attempts: row.attempts,
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
  };
}

export function toAuditDto(row: AuditRow, moduleRows: AuditModuleRow[]): AuditDto {
  const modules = moduleRows.map(toModuleDto);
  return {
    id: row.id,
    projectId: row.project_id,
    snapshotId: row.snapshot_id,
    profile: row.profile,
    status: row.status,
    cancelRequested: row.cancel_requested,
    createdAt: row.created_at.toISOString(),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    modules,
    plan: row.plan,
    progress: {
      total: modules.length,
      done: modules.filter((m) => m.status !== 'pending' && m.status !== 'running').length,
    },
  };
}

export function toAuditSummaryDto(row: AuditSummaryRow): AuditSummaryDto {
  const moduleCounts = Object.fromEntries(ALL_MODULE_STATUSES.map((s) => [s, 0])) as Record<
    AuditModuleStatus,
    number
  >;
  for (const [status, n] of Object.entries(row.counts ?? {})) {
    if (status in moduleCounts) moduleCounts[status as AuditModuleStatus] = Number(n);
  }
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    profile: row.profile,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    finishedAt: iso(row.finished_at),
    moduleCounts,
  };
}
