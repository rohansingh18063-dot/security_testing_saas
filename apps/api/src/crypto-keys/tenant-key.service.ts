import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { KeyPurpose } from '@audit/shared';
import { CRYPTO_KEYS_CONFIG } from './crypto-keys.config';
import type { CryptoKeysConfig } from './crypto-keys.config';
import { CryptoKeysError } from './crypto-keys.errors';
import { DEK_BYTES, decryptEnvelope, decryptEnvelopeToString, encryptEnvelope, parseEnvelope } from './envelope';
import type { EnvelopeBinding } from './envelope';
import { KEK_PROVIDER } from './crypto-keys.tokens';
import type { KekProvider } from './kek-provider';
import { KEYS_SYSTEM_ACTOR_ID, KEY_STORE } from './key-store';
import type { DekRow, KeyStore } from './key-store';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CACHE_ENTRIES = 1000;

/** Injectable clock so cache expiry is testable without timers. */
export const KEYS_CLOCK = Symbol('KEYS_CLOCK');
export type Clock = () => number;

/**
 * Envelope encryption per tenant:
 *   data  --AES-256-GCM(DEK_org_vN, AAD=org|purpose|version|record)-->  envelope string (stored in the column)
 *   DEK   --KEK.wrap(AAD=org|version)-->  tenant_data_keys.wrapped_dek
 * The plaintext DEK exists only in this process, in a short-TTL cache, and is zeroed on eviction.
 *
 * Callers never see a DEK. They call encrypt/decrypt with the org id they obtained from the SESSION or the worker token
 * (never from a request body): the org id is part of the AAD, so even a bug that passes the wrong org's envelope fails
 * authentication instead of leaking data.
 */
@Injectable()
export class TenantKeyService {
  private readonly cache = new Map<string, { dek: Buffer; expiresAt: number }>();

  constructor(
    @Inject(KEY_STORE) private readonly store: KeyStore,
    @Inject(KEK_PROVIDER) private readonly kek: KekProvider,
    @Inject(CRYPTO_KEYS_CONFIG) private readonly config: CryptoKeysConfig,
    @Inject(KEYS_CLOCK) private readonly now: Clock = Date.now,
  ) {}

  /** Encrypts under the org's ACTIVE DEK, creating the first DEK lazily. Returns the envelope string. */
  async encrypt(orgId: string, purpose: KeyPurpose, plaintext: string, recordId?: string): Promise<string> {
    assertOrg(orgId);
    const { version, dek } = await this.activeDek(orgId);
    const binding: EnvelopeBinding = { orgId, purpose, dekVersion: version, recordId };
    return encryptEnvelope(dek, binding, plaintext);
  }

  /** Decrypts with whichever DEK version the envelope names (older versions stay readable until retired). */
  async decrypt(orgId: string, purpose: KeyPurpose, envelope: string, recordId?: string): Promise<string> {
    assertOrg(orgId);
    const { dekVersion } = parseEnvelope(envelope);
    const dek = await this.dekForVersion(orgId, dekVersion);
    return decryptEnvelopeToString(dek, { orgId, purpose, dekVersion, recordId }, envelope);
  }

  /**
   * Decrypt then encrypt under the ACTIVE DEK. Used by the lazy re-encryption step after a DEK rotation (and by the column
   * migration job). The plaintext only lives in this call.
   */
  async reencrypt(orgId: string, purpose: KeyPurpose, envelope: string, recordId?: string): Promise<string> {
    assertOrg(orgId);
    const { dekVersion } = parseEnvelope(envelope);
    const old = await this.dekForVersion(orgId, dekVersion);
    const pt = decryptEnvelope(old, { orgId, purpose, dekVersion, recordId }, envelope);
    try {
      const { version, dek } = await this.activeDek(orgId);
      return encryptEnvelope(dek, { orgId, purpose, dekVersion: version, recordId }, pt);
    } finally {
      pt.fill(0);
    }
  }

  /** True when the envelope is NOT under the active DEK version (a candidate for lazy re-encryption). Reads no plaintext. */
  async isStale(orgId: string, envelope: string): Promise<boolean> {
    assertOrg(orgId);
    const active = (await this.store.list(orgId)).find((r) => r.status === 'active');
    return !active || parseEnvelope(envelope).dekVersion !== active.version;
  }

  /** Called by rotation and shredding so this process stops using a key at once (other processes wait out the TTL). */
  evictOrg(orgId: string): void {
    for (const [k, v] of this.cache) {
      if (k.startsWith(`${orgId.toLowerCase()}:`)) {
        v.dek.fill(0);
        this.cache.delete(k);
      }
    }
  }

  // ----------------------------------------------------------------------------------------------- internals

  private async activeDek(orgId: string): Promise<{ version: number; dek: Buffer }> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const rows = await this.store.list(orgId);
      if (rows.some((r) => r.status === 'shredded')) throw new CryptoKeysError('tenant_shredded', 'this tenant\'s keys were destroyed');
      const active = rows.find((r) => r.status === 'active');
      if (active) return { version: active.version, dek: await this.unwrapCached(active) };
      if (rows.length > 0) throw new CryptoKeysError('key_version_unknown', 'no active key version'); // inconsistent state: refuse
      // No keys yet: create version 1. A concurrent creator may win; then we loop and read theirs.
      const dek = randomBytes(DEK_BYTES);
      try {
        const wrapped = await this.kek.wrap(dek, { orgId, dekVersion: 1 });
        const ok = await this.store.createFirst(
          { orgId, version: 1, kekId: wrapped.kekId, kekVersion: wrapped.kekVersion, wrapped: wrapped.blob },
          KEYS_SYSTEM_ACTOR_ID,
        );
        if (ok) {
          this.put(orgId, 1, dek);
          return { version: 1, dek: this.cache.get(cacheKey(orgId, 1))!.dek };
        }
      } finally {
        dek.fill(0); // the cache holds its own copy when it kept one
      }
    }
    throw new CryptoKeysError('conflict', 'could not establish a tenant key');
  }

  private async dekForVersion(orgId: string, version: number): Promise<Buffer> {
    const hit = this.fromCache(orgId, version);
    if (hit) {
      // A cached key is only valid while the tenant is not shredded in THIS process (evictOrg) or past TTL elsewhere.
      return hit;
    }
    const rows = await this.store.list(orgId);
    if (rows.some((r) => r.status === 'shredded')) throw new CryptoKeysError('tenant_shredded', 'this tenant\'s keys were destroyed');
    const row = rows.find((r) => r.version === version);
    if (!row) throw new CryptoKeysError('key_version_unknown', 'unknown key version');
    return this.unwrapCached(row);
  }

  private async unwrapCached(row: DekRow): Promise<Buffer> {
    const hit = this.fromCache(row.orgId, row.version);
    if (hit) return hit;
    if (row.status === 'shredded' || !row.wrapped) throw new CryptoKeysError('tenant_shredded', 'this tenant\'s keys were destroyed');
    const dek = await this.kek.unwrap(
      { kekId: row.kekId, kekVersion: row.kekVersion, blob: row.wrapped },
      { orgId: row.orgId, dekVersion: row.version },
    );
    if (dek.length !== DEK_BYTES) throw new CryptoKeysError('decrypt_failed', 'decryption failed');
    this.put(row.orgId, row.version, dek);
    return this.cache.get(cacheKey(row.orgId, row.version))!.dek;
  }

  private fromCache(orgId: string, version: number): Buffer | null {
    const k = cacheKey(orgId, version);
    const e = this.cache.get(k);
    if (!e) return null;
    if (e.expiresAt <= this.now()) {
      e.dek.fill(0);
      this.cache.delete(k);
      return null;
    }
    return e.dek;
  }

  /** Stores a COPY (the caller zeroes its own buffer). TTL 0 disables caching by never keeping an entry. */
  private put(orgId: string, version: number, dek: Buffer): void {
    if (this.config.dekCacheTtlMs <= 0) {
      // No cache: still need to hand a buffer back. Keep a single-use entry that expires immediately is useless, so
      // store with a 1 ms life; fromCache() discards it on the next call.
      this.cache.set(cacheKey(orgId, version), { dek: Buffer.from(dek), expiresAt: this.now() + 1 });
      return;
    }
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value as string | undefined; // Map keeps insertion order
      if (oldest !== undefined) {
        this.cache.get(oldest)?.dek.fill(0);
        this.cache.delete(oldest);
      }
    }
    this.cache.set(cacheKey(orgId, version), { dek: Buffer.from(dek), expiresAt: this.now() + this.config.dekCacheTtlMs });
  }
}

const cacheKey = (orgId: string, version: number): string => `${orgId.toLowerCase()}:${version}`;

function assertOrg(orgId: string): void {
  if (!UUID_RE.test(orgId)) throw new CryptoKeysError('invalid_input', 'orgId must be a UUID');
}
