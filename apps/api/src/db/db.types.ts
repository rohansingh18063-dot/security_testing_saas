import type { PoolClient } from 'pg';

/** Identity of the caller for a tenant-scoped transaction. Both must be UUIDs. */
export interface TenantContext {
  orgId: string;
  userId: string;
}

/** Callback run inside a transaction; the client is released by DbService afterwards. */
export type TxFn<T> = (client: PoolClient) => Promise<T>;

/** Postgres GUC names read by the RLS policies (see migrations). */
export const GUC_ORG_ID = 'app.current_org_id';
export const GUC_USER_ID = 'app.current_user_id';
