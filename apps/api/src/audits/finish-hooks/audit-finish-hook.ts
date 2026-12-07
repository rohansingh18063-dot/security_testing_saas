import type { PoolClient } from 'pg';

/**
 * Extension point for work that must happen when an audit finishes (findings promotion,
 * check results and scores, ...). Several workstreams add hooks without editing each other's files.
 *
 * Rules for hook authors:
 * - run() executes INSIDE the finish transaction, already scoped to the tenant (RLS GUCs are set on ctx.client).
 * - Hooks must be idempotent: finish can be retried.
 * - Use ONLY ctx.client for SQL. Never open a second connection.
 * - Never log finding/package data; counts and ids only.
 * - A hook that throws is rolled back to its own SAVEPOINT by the registry and logged by name only;
 *   it never blocks the audit from finishing.
 */
export interface AuditFinishContext {
  client: PoolClient;
  orgId: string;
  auditId: string;
  projectId: string;
  snapshotId: string;
  /** Final audit status already computed: completed | completed_partial | failed | cancelled */
  finalStatus: string;
}

export interface AuditFinishHook {
  /** Stable unique name, used in logs. */
  readonly name: string;
  /** Lower runs first. findings promotion = 10, checks + scores = 20, anything else >= 30. */
  readonly order: number;
  run(ctx: AuditFinishContext): Promise<void>;
}
