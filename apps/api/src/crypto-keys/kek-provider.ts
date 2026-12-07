import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { CryptoKeysError } from './crypto-keys.errors';

/**
 * KEK abstraction. A KEK (key-encryption key) only ever wraps/unwraps small DEKs; it never touches customer data.
 * Implementations MUST bind the wrap to {orgId, dekVersion} (AAD / encryption context) so a wrapped DEK copied from one
 * org's row to another's fails to unwrap.
 */
export interface KekWrapContext {
  orgId: string;
  dekVersion: number;
}

export interface WrappedKey {
  /** Provider key name ('local-dev' or the KMS key id used). Stored in tenant_data_keys.kek_id. */
  kekId: string;
  /** Provider key version. Stored in tenant_data_keys.kek_version. */
  kekVersion: string;
  /** Opaque provider output. */
  blob: Buffer;
}

export interface KekProvider {
  readonly kind: 'local-dev' | 'cloud-kms';
  /** What a NEW wrap would use. The rotation job re-wraps every DEK whose stored (kekId, kekVersion) differs. */
  current(orgId: string): { kekId: string; kekVersion: string };
  wrap(dek: Buffer, ctx: KekWrapContext): Promise<WrappedKey>;
  unwrap(wrapped: WrappedKey, ctx: KekWrapContext): Promise<Buffer>;
  /**
   * Per-tenant-KEK mode only: schedule destruction of the org's KEK. This is what makes crypto-shredding survive database
   * backups (the wrapped DEK in an old backup can no longer be unwrapped). Absent on shared-KEK providers.
   */
  destroyTenantKek?(orgId: string): Promise<boolean>;
}

const wrapAad = (ctx: KekWrapContext): Buffer =>
  Buffer.from(`audit-kek-wrap/v1|org=${ctx.orgId.toLowerCase()}|dek=${ctx.dekVersion}`, 'utf8');

/**
 * Development KEK: AES-256-GCM with keys held in memory (loaded from env by crypto-keys.config.ts).
 * NOT production protection: anyone who can read the process environment can read every tenant's DEKs.
 * Multiple versions are supported so KEK rotation (re-wrap) is testable without a cloud account.
 */
export class LocalDevKekProvider implements KekProvider {
  readonly kind = 'local-dev' as const;
  private readonly kekId = 'local-dev';

  constructor(
    private readonly keys: Map<string, Buffer>,
    private readonly currentVersion: string,
  ) {
    if (!keys.has(currentVersion)) throw new CryptoKeysError('kek_config_invalid', 'current KEK version is not loaded');
    for (const k of keys.values()) if (k.length !== 32) throw new CryptoKeysError('kek_config_invalid', 'a KEK must be 32 bytes');
  }

  current(): { kekId: string; kekVersion: string } {
    return { kekId: this.kekId, kekVersion: this.currentVersion };
  }

  async wrap(dek: Buffer, ctx: KekWrapContext): Promise<WrappedKey> {
    const key = this.keys.get(this.currentVersion)!;
    const nonce = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
    c.setAAD(wrapAad(ctx));
    const ct = Buffer.concat([c.update(dek), c.final()]);
    return { kekId: this.kekId, kekVersion: this.currentVersion, blob: Buffer.concat([nonce, ct, c.getAuthTag()]) };
  }

  async unwrap(wrapped: WrappedKey, ctx: KekWrapContext): Promise<Buffer> {
    const key = this.keys.get(wrapped.kekVersion);
    // An old KEK version that was removed from LOCAL_KEK_KEYS before every DEK was re-wrapped: fail closed.
    if (wrapped.kekId !== this.kekId || !key) throw new CryptoKeysError('kek_unavailable', 'the key that wrapped this data key is not available');
    const b = wrapped.blob;
    if (b.length < 12 + 16 + 1) throw new CryptoKeysError('decrypt_failed', 'decryption failed');
    try {
      const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 });
      d.setAAD(wrapAad(ctx));
      d.setAuthTag(b.subarray(b.length - 16));
      return Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]);
    } catch {
      throw new CryptoKeysError('decrypt_failed', 'decryption failed');
    }
  }
}

/**
 * The only thing the cloud adapter needs from a KMS SDK. The real implementation (AWS KMS, GCP KMS, Azure Key Vault,
 * HashiCorp Vault transit) lives outside this module so no SDK is a dependency here.
 * TODO(pin on first install): choose the provider SDK and write the adapter. Each provider names "encryption context /
 * AAD" differently; the adapter MUST pass `context` as authenticated context, not as a mere label. Not verified here.
 */
export interface KmsClient {
  encrypt(keyId: string, plaintext: Buffer, context: Record<string, string>): Promise<{ ciphertext: Buffer; keyVersion: string }>;
  decrypt(keyId: string, ciphertext: Buffer, context: Record<string, string>): Promise<Buffer>;
  /** Per-tenant mode: create the key if absent (idempotent). */
  ensureKey?(keyId: string): Promise<void>;
  /** Per-tenant mode: schedule key destruction (providers enforce a waiting period; the key is unusable at once or soon after). */
  scheduleKeyDestruction?(keyId: string): Promise<void>;
}
export const KMS_CLIENT = Symbol('KMS_CLIENT');

/** Placeholder used when no KMS adapter is wired: every call fails closed instead of silently falling back to local keys. */
export class UnwiredKmsClient implements KmsClient {
  private fail(): never {
    throw new CryptoKeysError('kek_unavailable', 'no KMS client is wired (KEY_PROVIDER=cloud-kms needs an adapter)');
  }
  async encrypt(): Promise<never> {
    return this.fail();
  }
  async decrypt(): Promise<never> {
    return this.fail();
  }
}

export class CloudKmsKekProvider implements KekProvider {
  readonly kind = 'cloud-kms' as const;

  constructor(
    private readonly client: KmsClient,
    private readonly keyIdTemplate: string,
    private readonly mode: 'shared' | 'per_tenant',
  ) {}

  private keyIdFor(orgId: string): string {
    // orgId is validated as a UUID by every caller path (envelope.ts / service), so substitution cannot inject text.
    if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw new CryptoKeysError('invalid_input', 'orgId must be a UUID');
    return this.mode === 'per_tenant' ? this.keyIdTemplate.replace('{orgId}', orgId.toLowerCase()) : this.keyIdTemplate;
  }

  /** The KMS key VERSION is only known after a call, so `current` reports the key id and a stable marker version. */
  current(orgId: string): { kekId: string; kekVersion: string } {
    return { kekId: this.keyIdFor(orgId), kekVersion: 'kms-primary' };
  }

  private context(ctx: KekWrapContext): Record<string, string> {
    return { purpose: 'tenant-dek', org: ctx.orgId.toLowerCase(), dek: String(ctx.dekVersion) };
  }

  async wrap(dek: Buffer, ctx: KekWrapContext): Promise<WrappedKey> {
    const keyId = this.keyIdFor(ctx.orgId);
    if (this.mode === 'per_tenant') await this.client.ensureKey?.(keyId);
    const out = await this.client.encrypt(keyId, dek, this.context(ctx));
    return { kekId: keyId, kekVersion: out.keyVersion, blob: out.ciphertext };
  }

  async unwrap(wrapped: WrappedKey, ctx: KekWrapContext): Promise<Buffer> {
    // Use the key id RECORDED on the row (it may predate a template change), but only if it is this org's key in
    // per_tenant mode: a row pointing at another org's KMS key is refused.
    if (this.mode === 'per_tenant' && wrapped.kekId !== this.keyIdFor(ctx.orgId)) {
      throw new CryptoKeysError('decrypt_failed', 'decryption failed');
    }
    return this.client.decrypt(wrapped.kekId, wrapped.blob, this.context(ctx));
  }

  async destroyTenantKek(orgId: string): Promise<boolean> {
    if (this.mode !== 'per_tenant') return false; // shared KEK: nothing tenant-specific to destroy
    if (!this.client.scheduleKeyDestruction) {
      throw new CryptoKeysError('kek_unavailable', 'the KMS adapter cannot destroy keys');
    }
    await this.client.scheduleKeyDestruction(this.keyIdFor(orgId));
    return true;
  }
}
