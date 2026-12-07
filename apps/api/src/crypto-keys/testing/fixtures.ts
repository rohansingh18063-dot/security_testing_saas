import { randomBytes } from 'node:crypto';
import type { CryptoKeysConfig } from '../crypto-keys.config';
import { LocalDevKekProvider } from '../kek-provider';
import type { DekRow, KeyStore, NewDek } from '../key-store';

// Test-only helpers. Everything is obviously fake: random in-memory keys, placeholder UUIDs. Nothing touches Postgres.

export const ORG_A = '11111111-1111-4111-8111-111111111111';
export const ORG_B = '33333333-3333-4333-8333-333333333333';
export const USER_1 = '22222222-2222-4222-8222-222222222222';
export const REC_1 = '55555555-5555-4555-8555-555555555555';
export const REC_2 = '66666666-6666-4666-8666-666666666666';

export const testConfig = (over: Partial<CryptoKeysConfig> = {}): CryptoKeysConfig => ({
  provider: 'local-dev',
  dekCacheTtlMs: 300_000,
  dekMaxAgeDays: 90,
  rotationBatch: 50,
  ...over,
});

export const newLocalKek = (versions: string[] = ['1'], current = versions[versions.length - 1]!): LocalDevKekProvider =>
  new LocalDevKekProvider(new Map(versions.map((v) => [v, randomBytes(32)])), current);

/**
 * In-memory KeyStore with the same rules as migration 0032 (one active, terminal shredded, no key after shred, CAS re-wrap),
 * so the service-level guarantees can be asserted without a database. The DB triggers have their own integration tests.
 */
export class MemoryKeyStore implements KeyStore {
  rows: DekRow[] = [];
  secretsDeleted: string[] = [];
  events: { orgId: string; type: string }[] = [];
  /** Test hook: make the next createFirst lose a race (another writer inserted first). */
  loseNextCreate = false;

  async list(orgId: string): Promise<DekRow[]> {
    return this.rows.filter((r) => r.orgId === orgId).map((r) => ({ ...r, wrapped: r.wrapped ? Buffer.from(r.wrapped) : null }));
  }

  async createFirst(row: NewDek, _actorId?: string): Promise<boolean> {
    if (this.loseNextCreate) {
      this.loseNextCreate = false;
      // The "other writer" inserts its own version 1 (different DEK) before us.
      this.rows.push({ orgId: row.orgId, version: 1, status: 'active', kekId: row.kekId, kekVersion: row.kekVersion, wrapped: row.wrapped, createdAt: new Date() });
      return false;
    }
    if (this.rows.some((r) => r.orgId === row.orgId)) return false;
    this.rows.push({ ...row, status: 'active', createdAt: new Date() });
    this.events.push({ orgId: row.orgId, type: 'dek_created' });
    return true;
  }

  async rotateTo(row: NewDek, expectedActive: number, _actorId?: string): Promise<boolean> {
    const active = this.rows.find((r) => r.orgId === row.orgId && r.status === 'active' && r.version === expectedActive);
    if (!active) return false;
    active.status = 'decrypt_only';
    this.rows.push({ ...row, status: 'active', createdAt: new Date() });
    this.events.push({ orgId: row.orgId, type: 'dek_rotated' });
    return true;
  }

  async rewrap(orgId: string, version: number, from: { kekId: string; kekVersion: string }, to: { kekId: string; kekVersion: string; wrapped: Buffer }): Promise<boolean> {
    const r = this.rows.find((x) => x.orgId === orgId && x.version === version && x.status !== 'shredded' && x.kekId === from.kekId && x.kekVersion === from.kekVersion);
    if (!r) return false;
    r.kekId = to.kekId;
    r.kekVersion = to.kekVersion;
    r.wrapped = to.wrapped;
    this.events.push({ orgId, type: 'kek_rewrapped' });
    return true;
  }

  async shred(orgId: string): Promise<number> {
    let n = 0;
    for (const r of this.rows) {
      if (r.orgId === orgId && r.status !== 'shredded') {
        r.status = 'shredded';
        r.wrapped = null;
        n++;
      }
    }
    this.secretsDeleted.push(orgId);
    if (n > 0) this.events.push({ orgId, type: 'tenant_shredded' });
    return n;
  }

  async orgsNeedingRewrap(target: { kekId: string; kekVersion: string }, limit: number): Promise<string[]> {
    const ids = new Set(this.rows.filter((r) => r.status !== 'shredded' && (r.kekId !== target.kekId || r.kekVersion !== target.kekVersion)).map((r) => r.orgId));
    return [...ids].slice(0, limit);
  }

  async orgsWithDekDue(maxAgeDays: number, limit: number): Promise<string[]> {
    const cutoff = Date.now() - maxAgeDays * 86_400_000;
    return this.rows.filter((r) => r.status === 'active' && r.createdAt.getTime() < cutoff).map((r) => r.orgId).slice(0, limit);
  }
}
