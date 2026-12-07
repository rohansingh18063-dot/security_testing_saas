import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { CRYPTO_KEYS_CONFIG } from './crypto-keys.config';
import type { CryptoKeysConfig } from './crypto-keys.config';
import { CryptoKeysError } from './crypto-keys.errors';
import { KEK_PROVIDER } from './crypto-keys.tokens';
import { DEK_BYTES } from './envelope';
import type { KekProvider } from './kek-provider';
import { KEYS_SYSTEM_ACTOR_ID, KEY_STORE } from './key-store';
import type { KeyStore } from './key-store';
import { TenantKeyService } from './tenant-key.service';

export interface RotationRunSummary {
  rewrappedOrgs: number;
  rewrappedKeys: number;
  rotatedOrgs: number;
  failedOrgs: number;
}

/**
 * Two different rotations, deliberately kept apart:
 *
 *  1. KEK rotation (cheap, no data touched): every DEK whose stored (kekId, kekVersion) differs from the provider's
 *     CURRENT key is unwrapped with the old KEK and wrapped with the new one. Ciphertext in customer columns is NOT
 *     re-encrypted and no column is read. Old KEK versions can be retired once `orgsNeedingRewrap` returns nothing.
 *
 *  2. DEK rotation (per tenant, on a schedule or on suspicion of compromise): a new DEK version becomes active, the old one
 *     becomes decrypt_only so existing ciphertext stays readable. New writes use the new version at once. Old ciphertext
 *     is re-encrypted lazily (TenantKeyService.reencrypt on read/write, or the column migration job); an old DEK version
 *     may only be retired when no ciphertext references it (see docs/key-management.md; retirement is NOT automated here
 *     because proving "nothing references version N" needs a scan of every encrypted column).
 *
 * Every step is compare-and-set in the store, so two concurrent runs (two API replicas) cannot double-rotate.
 */
@Injectable()
export class KeyRotationService {
  private readonly logger = new Logger(KeyRotationService.name);

  constructor(
    @Inject(KEY_STORE) private readonly store: KeyStore,
    @Inject(KEK_PROVIDER) private readonly kek: KekProvider,
    @Inject(CRYPTO_KEYS_CONFIG) private readonly config: CryptoKeysConfig,
    private readonly keys: TenantKeyService,
  ) {}

  /** Rotates the org's DEK. Returns the new version, or null if another process rotated first (nothing to do). */
  async rotateDek(orgId: string, actorId: string = KEYS_SYSTEM_ACTOR_ID): Promise<number | null> {
    const rows = await this.store.list(orgId);
    if (rows.some((r) => r.status === 'shredded')) throw new CryptoKeysError('tenant_shredded', 'this tenant\'s keys were destroyed');
    const active = rows.find((r) => r.status === 'active');
    if (!active) throw new CryptoKeysError('key_version_unknown', 'the org has no key yet; nothing to rotate');
    const nextVersion = Math.max(...rows.map((r) => r.version)) + 1;

    const dek = randomBytes(DEK_BYTES);
    try {
      const wrapped = await this.kek.wrap(dek, { orgId, dekVersion: nextVersion });
      const ok = await this.store.rotateTo(
        { orgId, version: nextVersion, kekId: wrapped.kekId, kekVersion: wrapped.kekVersion, wrapped: wrapped.blob },
        active.version,
        actorId,
      );
      this.keys.evictOrg(orgId); // this process picks up the new active version on the next call
      return ok ? nextVersion : null;
    } finally {
      dek.fill(0);
    }
  }

  /** Re-wraps every non-shredded DEK of one org under the provider's current KEK. Returns how many were re-wrapped. */
  async rewrapOrg(orgId: string, actorId: string = KEYS_SYSTEM_ACTOR_ID): Promise<number> {
    const target = this.kek.current(orgId);
    const rows = await this.store.list(orgId);
    let n = 0;
    for (const row of rows) {
      if (row.status === 'shredded' || !row.wrapped) continue;
      if (row.kekId === target.kekId && row.kekVersion === target.kekVersion) continue;
      const dek = await this.kek.unwrap(
        { kekId: row.kekId, kekVersion: row.kekVersion, blob: row.wrapped },
        { orgId, dekVersion: row.version },
      );
      try {
        const w = await this.kek.wrap(dek, { orgId, dekVersion: row.version });
        const ok = await this.store.rewrap(
          orgId,
          row.version,
          { kekId: row.kekId, kekVersion: row.kekVersion },
          { kekId: w.kekId, kekVersion: w.kekVersion, wrapped: w.blob },
          actorId,
        );
        if (ok) n++;
      } finally {
        dek.fill(0);
      }
    }
    return n;
  }

  /**
   * One scheduled run: re-wrap orgs on an old KEK, then rotate DEKs older than CRYPTO_DEK_MAX_AGE_DAYS.
   * One failing org never stops the batch; the log line has the org id and an error CODE only (no key material).
   * Idempotent: running it twice in a row does nothing the second time.
   */
  async runOnce(): Promise<RotationRunSummary> {
    const summary: RotationRunSummary = { rewrappedOrgs: 0, rewrappedKeys: 0, rotatedOrgs: 0, failedOrgs: 0 };
    const limit = this.config.rotationBatch;

    // Per-tenant KMS mode reports a different kekId per org, so the "target" below is only meaningful for a shared KEK.
    // In per-tenant mode the discovery query still lists orgs whose kek_id differs from the placeholder, and rewrapOrg
    // then skips the ones already on their own key. Cost: a scan of those rows per run (see open questions in the note).
    const probe = this.kek.current('00000000-0000-4000-8000-000000000000');
    const needRewrap = await this.store.orgsNeedingRewrap(probe, limit);
    for (const orgId of needRewrap) {
      try {
        const n = await this.rewrapOrg(orgId);
        if (n > 0) {
          summary.rewrappedOrgs++;
          summary.rewrappedKeys += n;
        }
      } catch (e) {
        summary.failedOrgs++;
        this.logger.warn(`kek rewrap failed org=${orgId} code=${codeOf(e)}`);
      }
    }

    const due = await this.store.orgsWithDekDue(this.config.dekMaxAgeDays, limit);
    for (const orgId of due) {
      try {
        if ((await this.rotateDek(orgId)) !== null) summary.rotatedOrgs++;
      } catch (e) {
        summary.failedOrgs++;
        this.logger.warn(`dek rotation failed org=${orgId} code=${codeOf(e)}`);
      }
    }
    return summary;
  }
}

const codeOf = (e: unknown): string => (e instanceof CryptoKeysError ? e.code : 'error');
