import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';

/** Nil UUID: the actor recorded for system jobs (same value as 3a's LLM_SYSTEM_USER_ID; kept local to avoid coupling). */
export const KEYS_SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

export type DekStatus = 'active' | 'decrypt_only' | 'shredded';

export interface DekRow {
  orgId: string;
  version: number;
  status: DekStatus;
  kekId: string;
  kekVersion: string;
  /** null only when status === 'shredded' (DB CHECK). */
  wrapped: Buffer | null;
  createdAt: Date;
}

export type KeyEventType = 'dek_created' | 'dek_rotated' | 'kek_rewrapped' | 'tenant_shredded';

export interface NewDek {
  orgId: string;
  version: number;
  kekId: string;
  kekVersion: string;
  wrapped: Buffer;
}

/**
 * Persistence port. The service layer holds all crypto and policy; the store only does atomic, org-scoped row work, so
 * tests can substitute an in-memory store and prove rotation/shredding semantics without Postgres.
 * Every method either succeeds atomically or returns false/0 on a lost race. None returns plaintext key material.
 */
export interface KeyStore {
  list(orgId: string): Promise<DekRow[]>;
  /** Inserts version 1 as active. false when another writer created it first (caller reloads). */
  createFirst(row: NewDek, actorId: string): Promise<boolean>;
  /** Atomically demotes active version `expectedActive` and inserts the next version as active. false on a lost race. */
  rotateTo(row: NewDek, expectedActive: number, actorId: string): Promise<boolean>;
  /** Compare-and-set re-wrap: only if the row still has (fromKekId, fromKekVersion) and is not shredded. */
  rewrap(orgId: string, version: number, from: { kekId: string; kekVersion: string }, to: { kekId: string; kekVersion: string; wrapped: Buffer }, actorId: string): Promise<boolean>;
  /** Destroys every key version of the org and every stored BYOK ciphertext. Returns the number of key versions destroyed. Idempotent. */
  shred(orgId: string, actorId: string): Promise<number>;
  orgsNeedingRewrap(target: { kekId: string; kekVersion: string }, limit: number): Promise<string[]>;
  orgsWithDekDue(maxAgeDays: number, limit: number): Promise<string[]>;
}

export const KEY_STORE = Symbol('KEY_STORE');

type DekDbRow = {
  org_id: string;
  version: number;
  status: DekStatus;
  kek_id: string;
  kek_version: string;
  wrapped_dek: Buffer | null;
  created_at: Date;
};

/**
 * Postgres implementation (0032). Tenant rows go through DbService.withTenant (RLS applies); the two discovery queries use
 * the SECURITY DEFINER functions from the migration. All SQL is bound parameters.
 */
@Injectable()
export class PgKeyStore implements KeyStore {
  constructor(private readonly db: DbService) {}

  private tenant<T>(orgId: string, actorId: string, fn: Parameters<DbService['withTenant']>[1]): Promise<T> {
    return this.db.withTenant({ orgId, userId: actorId }, fn) as Promise<T>;
  }

  async list(orgId: string): Promise<DekRow[]> {
    return this.tenant<DekRow[]>(orgId, KEYS_SYSTEM_ACTOR_ID, async (c) => {
      const r = await c.query<DekDbRow>(
        `SELECT org_id, version, status, kek_id, kek_version, wrapped_dek, created_at
           FROM tenant_data_keys WHERE org_id = $1::uuid ORDER BY version`,
        [orgId],
      );
      return r.rows.map((x) => ({
        orgId: x.org_id,
        version: x.version,
        status: x.status,
        kekId: x.kek_id,
        kekVersion: x.kek_version,
        wrapped: x.wrapped_dek,
        createdAt: x.created_at,
      }));
    });
  }

  async createFirst(row: NewDek, actorId: string): Promise<boolean> {
    return this.tenant<boolean>(row.orgId, actorId, async (c) => {
      // ON CONFLICT DO NOTHING covers the (org_id, version) and one-active unique indexes: a lost race inserts 0 rows.
      const r = await c.query(
        `INSERT INTO tenant_data_keys (org_id, version, status, kek_id, kek_version, wrapped_dek)
         VALUES ($1::uuid, 1, 'active', $2, $3, $4) ON CONFLICT DO NOTHING`,
        [row.orgId, row.kekId, row.kekVersion, row.wrapped],
      );
      if (r.rowCount !== 1) return false;
      await this.event(c, row.orgId, 'dek_created', 1, actorId, { kekVersion: row.kekVersion });
      return true;
    });
  }

  async rotateTo(row: NewDek, expectedActive: number, actorId: string): Promise<boolean> {
    return this.tenant<boolean>(row.orgId, actorId, async (c) => {
      const demoted = await c.query(
        `UPDATE tenant_data_keys SET status = 'decrypt_only'
          WHERE org_id = $1::uuid AND version = $2 AND status = 'active'`,
        [row.orgId, expectedActive],
      );
      if (demoted.rowCount !== 1) return false;
      const ins = await c.query(
        `INSERT INTO tenant_data_keys (org_id, version, status, kek_id, kek_version, wrapped_dek)
         VALUES ($1::uuid, $2, 'active', $3, $4, $5) ON CONFLICT DO NOTHING`,
        [row.orgId, row.version, row.kekId, row.kekVersion, row.wrapped],
      );
      if (ins.rowCount !== 1) {
        // Cannot happen after a successful demotion unless the version number was stale: abort the whole transaction.
        throw new Error('rotation insert lost a race after demotion');
      }
      await this.event(c, row.orgId, 'dek_rotated', row.version, actorId, { from: expectedActive, kekVersion: row.kekVersion });
      return true;
    });
  }

  async rewrap(
    orgId: string,
    version: number,
    from: { kekId: string; kekVersion: string },
    to: { kekId: string; kekVersion: string; wrapped: Buffer },
    actorId: string,
  ): Promise<boolean> {
    return this.tenant<boolean>(orgId, actorId, async (c) => {
      const r = await c.query(
        `UPDATE tenant_data_keys
            SET kek_id = $3, kek_version = $4, wrapped_dek = $5, rewrapped_at = now()
          WHERE org_id = $1::uuid AND version = $2 AND status <> 'shredded' AND kek_id = $6 AND kek_version = $7`,
        [orgId, version, to.kekId, to.kekVersion, to.wrapped, from.kekId, from.kekVersion],
      );
      if (r.rowCount !== 1) return false;
      await this.event(c, orgId, 'kek_rewrapped', version, actorId, { toKekVersion: to.kekVersion });
      return true;
    });
  }

  async shred(orgId: string, actorId: string): Promise<number> {
    return this.tenant<number>(orgId, actorId, async (c) => {
      const r = await c.query(
        `UPDATE tenant_data_keys
            SET status = 'shredded', wrapped_dek = NULL, shredded_at = now()
          WHERE org_id = $1::uuid AND status <> 'shredded'`,
        [orgId],
      );
      // Also drop every BYOK ciphertext: after shredding it is unreadable anyway, and keeping it only keeps dead data.
      await c.query('DELETE FROM tenant_secrets WHERE org_id = $1::uuid', [orgId]);
      const n = r.rowCount ?? 0;
      if (n > 0) await this.event(c, orgId, 'tenant_shredded', null, actorId, { versionsDestroyed: n });
      return n;
    });
  }

  async orgsNeedingRewrap(target: { kekId: string; kekVersion: string }, limit: number): Promise<string[]> {
    return this.db.withoutTenant(async (c) => {
      const r = await c.query<{ org_id: string }>('SELECT org_id FROM crypto_keys_orgs_needing_rewrap($1, $2, $3)', [
        target.kekId,
        target.kekVersion,
        limit,
      ]);
      return r.rows.map((x) => x.org_id);
    });
  }

  async orgsWithDekDue(maxAgeDays: number, limit: number): Promise<string[]> {
    return this.db.withoutTenant(async (c) => {
      const r = await c.query<{ org_id: string }>('SELECT org_id FROM crypto_keys_orgs_dek_due($1, $2)', [maxAgeDays, limit]);
      return r.rows.map((x) => x.org_id);
    });
  }

  private async event(
    c: { query: (sql: string, params: unknown[]) => Promise<unknown> },
    orgId: string,
    type: string,
    dekVersion: number | null,
    actorId: string,
    detail: Record<string, string | number>,
  ): Promise<void> {
    await c.query(
      `INSERT INTO tenant_key_events (org_id, event_type, dek_version, actor_id, detail)
       VALUES ($1::uuid, $2, $3, $4::uuid, $5::jsonb)`,
      [orgId, type, dekVersion, actorId, JSON.stringify(detail)],
    );
  }
}
