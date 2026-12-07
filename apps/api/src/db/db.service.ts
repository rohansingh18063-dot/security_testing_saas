import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { GUC_ORG_ID, GUC_USER_ID, TenantContext, TxFn } from './db.types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(name: string, value: unknown): asserts value is string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    // Do not echo the value: it may be attacker-controlled.
    throw new Error(`${name} must be a UUID`);
  }
}

/**
 * Single pg Pool for the app role (audit_app). All tenant data access goes
 * through withTenant(), which sets the RLS GUCs transaction-locally.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  private readonly logger = new Logger(DbService.name);
  private readonly pool: Pool;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is not set');
    }
    this.pool = new Pool({
      connectionString,
      max: 10,
      statement_timeout: 15_000,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    // An idle client erroring (e.g. server restart) must not crash the process.
    this.pool.on('error', (err) => this.logger.error(`Idle pg client error: ${err.message}`));
  }

  /**
   * Runs fn in a transaction with app.current_org_id / app.current_user_id set
   * (transaction-local, so they cannot leak to the next pool user).
   */
  async withTenant<T>(ctx: TenantContext, fn: TxFn<T>): Promise<T> {
    assertUuid('orgId', ctx?.orgId);
    assertUuid('userId', ctx?.userId);
    return this.run(fn, async (client) => {
      // Bound parameters only; is_local = true scopes to this transaction.
      await client.query('SELECT set_config($1, $2, true), set_config($3, $4, true)', [
        GUC_ORG_ID,
        ctx.orgId,
        GUC_USER_ID,
        ctx.userId,
      ]);
    });
  }

  /**
   * Transaction with no tenant context. Only for the SECURITY DEFINER functions that exist for exactly this purpose:
   * the auth_* functions, the github webhook lookups, and the Phase 3-7 definer functions (sso_*, live kill-lease and
   * target lookups, billing and notification claims, tenant-key and compliance lookups). Never for table reads.
   */
  async withoutTenant<T>(fn: TxFn<T>): Promise<T> {
    return this.run(fn);
  }

  private async run<T>(fn: TxFn<T>, setup?: (client: PoolClient) => Promise<void>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      try {
        if (setup) await setup(client);
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackErr) {
          this.logger.error(`ROLLBACK failed: ${(rollbackErr as Error).message}`);
        }
        throw err;
      }
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
