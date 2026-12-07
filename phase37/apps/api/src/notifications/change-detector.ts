import type { PoolClient } from 'pg';
import type { SeverityCounts } from '@audit/shared';
import type { ChangeSummary } from './notification-rules';

const EMPTY: SeverityCounts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };

// Findings a person decided to live with never raise an alert.
const ALERTABLE = `f.status NOT IN ('accepted_risk', 'false_positive')`;

// Same definition as audit-compare.service.ts: a finding "was verified fixed before head" when a 'verified' event
// predates the head audit's creation. $3 = head.created_at.
const VERIFIED_BEFORE_HEAD = `EXISTS (SELECT 1 FROM finding_events e
    WHERE e.finding_id = f.id AND e.type = 'verified' AND e.created_at < $3::timestamptz)`;

// "New" must mean newly introduced, not newly assessed: the finding's module has to have COMPLETED in the baseline.
const MODULE_COMPLETED_IN_BASE = `EXISTS (SELECT 1 FROM audit_modules bm
    WHERE bm.audit_id = $1 AND bm.module_id = f.module_id AND bm.status = 'completed')`;

const NEW_IN_HEAD = `FROM finding_occurrences h
    JOIN findings f ON f.id = h.finding_id
   WHERE h.audit_id = $2
     AND ${ALERTABLE}
     AND NOT EXISTS (SELECT 1 FROM finding_occurrences b WHERE b.finding_id = f.id AND b.audit_id = $1)
     AND ${MODULE_COMPLETED_IN_BASE}`;

/**
 * Compares the audit that just finished with the previous completed audit of the SAME project, using the same
 * occurrence/verified-event semantics as the compare page (audit-compare.service.ts), so an alert and the compare view
 * can never disagree about what is new or regressed. Runs on the finish transaction's client (RLS scoped); bound
 * parameters only; reads ids, severities and rule ids, never titles, paths or snippets.
 */
export async function detectChanges(client: PoolClient, orgId: string, projectId: string, auditId: string): Promise<ChangeSummary> {
  const head = await client.query<{ created_at: Date }>(`SELECT created_at FROM audits WHERE id = $1 AND org_id = $2`, [auditId, orgId]);
  if (head.rows.length === 0) return { baselineAuditId: null, newCounts: null, criticalNew: [], regressedCount: 0 };
  const headCreated = head.rows[0]!.created_at;

  const base = await client.query<{ id: string }>(
    `SELECT a.id FROM audits a
      WHERE a.org_id = $1 AND a.project_id = $2 AND a.id <> $3
        AND a.status IN ('completed', 'completed_partial') AND a.created_at < $4
      ORDER BY a.created_at DESC LIMIT 1`,
    [orgId, projectId, auditId, headCreated],
  );
  const baselineAuditId = base.rows[0]?.id ?? null;
  if (!baselineAuditId) return { baselineAuditId: null, newCounts: null, criticalNew: [], regressedCount: 0 };

  const counts = await client.query<{ severity: keyof SeverityCounts; n: string }>(
    `SELECT f.severity, count(*) AS n ${NEW_IN_HEAD} AND NOT ${VERIFIED_BEFORE_HEAD} GROUP BY f.severity`,
    [baselineAuditId, auditId, headCreated],
  );
  const newCounts: SeverityCounts = { ...EMPTY };
  for (const r of counts.rows) if (r.severity in newCounts) newCounts[r.severity] = Number(r.n);

  const critical = await client.query<{ id: string; rule_id: string }>(
    `SELECT f.id, f.rule_id ${NEW_IN_HEAD} AND f.severity = 'critical' AND NOT ${VERIFIED_BEFORE_HEAD} ORDER BY f.id LIMIT 10`,
    [baselineAuditId, auditId, headCreated],
  );

  const regressed = await client.query<{ n: string }>(
    `SELECT count(*) AS n ${NEW_IN_HEAD} AND ${VERIFIED_BEFORE_HEAD}`,
    [baselineAuditId, auditId, headCreated],
  );

  return {
    baselineAuditId,
    newCounts,
    criticalNew: critical.rows.map((r) => ({ findingId: r.id, ruleId: r.rule_id })),
    regressedCount: Number(regressed.rows[0]?.n ?? 0),
  };
}
