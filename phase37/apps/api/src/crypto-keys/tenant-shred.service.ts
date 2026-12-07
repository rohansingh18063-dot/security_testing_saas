import { Inject, Injectable, Logger } from '@nestjs/common';
import { CryptoKeysError } from './crypto-keys.errors';
import { KEK_PROVIDER } from './crypto-keys.tokens';
import type { KekProvider } from './kek-provider';
import { KEY_STORE } from './key-store';
import type { KeyStore } from './key-store';
import { TenantKeyService } from './tenant-key.service';

export interface ShredResult {
  /** Key versions destroyed by this call (0 when the tenant was already shredded or never had a key). */
  versionsDestroyed: number;
  /** True when a per-tenant KMS key was scheduled for destruction, which is what covers old database backups. */
  kmsKeyDestructionScheduled: boolean;
}

/**
 * Crypto-shredding for tenant deletion: destroy the tenant's wrapped DEKs (and BYOK ciphertext) so every envelope that was
 * ever written for the tenant becomes permanently unreadable, without hunting down copies of the ciphertext.
 *
 * INTERNAL ONLY. There is deliberately no HTTP route: the tenant-deletion flow (7d) calls this after its own confirmation,
 * grace period and audit entry. Irreversible by design (the DB trigger refuses any change to a shredded row).
 *
 * HONEST LIMIT: the wrapped DEK also exists in database backups and replicas taken before the shred. With a SHARED KEK
 * those copies stay unwrappable until the backup expires or the KEK itself is destroyed. With KMS_KEY_MODE=per_tenant this
 * service also schedules destruction of that org's KMS key, which makes old backups useless too. State whichever applies in
 * the customer-facing deletion text; never claim instant erasure from backups on the shared-KEK setup.
 */
@Injectable()
export class TenantShredService {
  private readonly logger = new Logger(TenantShredService.name);

  constructor(
    @Inject(KEY_STORE) private readonly store: KeyStore,
    @Inject(KEK_PROVIDER) private readonly kek: KekProvider,
    private readonly keys: TenantKeyService,
  ) {}

  /**
   * @param confirmOrgId must equal orgId: a guard against a caller wiring the wrong variable (cheap, catches real mistakes).
   */
  async shredTenant(orgId: string, confirmOrgId: string, actorId: string): Promise<ShredResult> {
    if (orgId !== confirmOrgId) throw new CryptoKeysError('invalid_input', 'confirmation does not match the org');
    // 1. Database first: after this commits, no process can unwrap a DEK that is not already cached.
    const versionsDestroyed = await this.store.shred(orgId, actorId);
    // 2. This process stops using cached copies immediately. Other API replicas stop within CRYPTO_DEK_CACHE_TTL_SECONDS.
    this.keys.evictOrg(orgId);
    // 3. Per-tenant KMS key (no-op for shared KEK). A failure here is reported but does not undo step 1: the DB state is
    //    already safe, and the call can be repeated (destroyTenantKek is idempotent at the provider by contract).
    let scheduled = false;
    if (this.kek.destroyTenantKek) {
      try {
        scheduled = await this.kek.destroyTenantKek(orgId);
      } catch (e) {
        this.logger.error(`tenant KMS key destruction failed org=${orgId} code=${e instanceof CryptoKeysError ? e.code : 'error'}`);
        throw e;
      }
    }
    return { versionsDestroyed, kmsKeyDestructionScheduled: scheduled };
  }
}
