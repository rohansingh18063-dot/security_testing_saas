import type { PoolClient } from 'pg';

/**
 * Per-rule finding counts for one audit and module, read on the caller's tenant-scoped client (RLS already applied by
 * DbService.withTenant or the finish transaction). Bound parameters only. Counts are the database truth; they are
 * used instead of the worker's own summary numbers when deciding failed vs passed.
 */
export async function loadT2RuleCounts(client: PoolClient, auditId: string, moduleId: string): Promise<Record<string, number>> {
  const r = await client.query<{ rule_id: string; n: number | string }>(
    `SELECT rule_id, count(*)::int AS n
       FROM audit_findings
      WHERE audit_id = $1 AND module_id = $2
      GROUP BY rule_id`,
    [auditId, moduleId],
  );
  const out: Record<string, number> = {};
  for (const row of r.rows) out[row.rule_id] = Number(row.n);
  return out;
}
