import type { PoolClient } from 'pg';

/**
 * Append-only audit_log row for the write scope. The live insertGithubAudit has a closed action union, so this module
 * writes through its own helper with the same SQL. Metadata carries ids, counts and fixed codes only: never a token,
 * a file name, a branch name chosen by a user, patch text or GitHub response text. Must run on a withTenant client.
 * `userId` null = system actor (webhook).
 */
export async function insertWriteAudit(
  client: PoolClient,
  p: {
    orgId: string;
    userId: string | null;
    action:
      | 'github.write_optin_requested'
      | 'github.write_optin_activated'
      | 'github.write_optin_revoked'
      | 'remediation.pr_delivery_started'
      | 'remediation.pr_opened'
      | 'remediation.pr_delivery_failed'
      | 'remediation.pr_merged'
      | 'remediation.pr_closed'
      | 'remediation.pr_reopened';
    resourceType: 'github_installation' | 'remediation_pr';
    resourceId: string;
    metadata?: Record<string, string | number | boolean | null>;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [p.orgId, p.userId, p.userId ? 'user' : 'system', p.action, p.resourceType, p.resourceId, JSON.stringify(p.metadata ?? {})],
  );
}
