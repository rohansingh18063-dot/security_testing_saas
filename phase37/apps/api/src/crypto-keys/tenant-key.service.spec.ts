import { CryptoKeysError } from './crypto-keys.errors';
import { KeyRotationService } from './key-rotation.service';
import { TenantKeyService } from './tenant-key.service';
import { TenantShredService } from './tenant-shred.service';
import { MemoryKeyStore, ORG_A, ORG_B, REC_1, REC_2, USER_1, newLocalKek, testConfig } from './testing/fixtures';
import { LocalDevKekProvider } from './kek-provider';
import { randomBytes } from 'node:crypto';

function setup(opts: { kekVersions?: string[]; now?: () => number; ttlMs?: number } = {}) {
  const store = new MemoryKeyStore();
  const kek = newLocalKek(opts.kekVersions ?? ['1']);
  const config = testConfig(opts.ttlMs === undefined ? {} : { dekCacheTtlMs: opts.ttlMs });
  const keys = new TenantKeyService(store, kek, config, opts.now ?? Date.now);
  const rotation = new KeyRotationService(store, kek, config, keys);
  const shred = new TenantShredService(store, kek, keys);
  return { store, kek, keys, rotation, shred, config };
}
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return e instanceof CryptoKeysError ? e.code : 'other';
  }
  return 'no_error';
};

describe('TenantKeyService', () => {
  it('creates the first key lazily, stores it ONLY wrapped, and round-trips', async () => {
    const { keys, store } = setup();
    expect(await store.list(ORG_A)).toHaveLength(0);
    const env = await keys.encrypt(ORG_A, 'idp_client_secret', 'client-secret-FAKE', REC_1);
    const rows = await store.list(ORG_A);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ version: 1, status: 'active' });
    expect(rows[0]!.wrapped!.length).toBeGreaterThan(32); // nonce + 32-byte DEK + tag, not a bare key
    expect(await keys.decrypt(ORG_A, 'idp_client_secret', env, REC_1)).toBe('client-secret-FAKE');
  });

  it('two orgs get different keys; an envelope from org A does not open as org B (wrong-org AAD and wrong key)', async () => {
    const { keys, store } = setup();
    const env = await keys.encrypt(ORG_A, 'byok_llm_key', 'secret-a', REC_1);
    await keys.encrypt(ORG_B, 'byok_llm_key', 'secret-b', REC_2);
    expect((await store.list(ORG_A))[0]!.wrapped!.equals((await store.list(ORG_B))[0]!.wrapped!)).toBe(false);
    expect(await code(keys.decrypt(ORG_B, 'byok_llm_key', env, REC_1))).toBe('decrypt_failed');
  });

  it('a wrapped DEK copied into another org row cannot be unwrapped (KEK wrap AAD binds the org)', async () => {
    const { keys, store } = setup();
    await keys.encrypt(ORG_A, 'byok_llm_key', 'secret-a', REC_1);
    const envB = await keys.encrypt(ORG_B, 'byok_llm_key', 'secret-b', REC_2);
    keys.evictOrg(ORG_B);
    const a = (await store.list(ORG_A))[0]!;
    const b = store.rows.find((r) => r.orgId === ORG_B)!;
    b.wrapped = a.wrapped; // attacker with DB write access swaps wrapped DEKs
    expect(await code(keys.decrypt(ORG_B, 'byok_llm_key', envB, REC_2))).toBe('decrypt_failed');
  });

  describe('DEK rotation', () => {
    it('old data stays readable; new writes use the new version', async () => {
      const { keys, rotation, store } = setup();
      const oldEnv = await keys.encrypt(ORG_A, 'byok_llm_key', 'old-secret', REC_1);
      expect(oldEnv.startsWith('ek1.1.')).toBe(true);

      expect(await rotation.rotateDek(ORG_A, USER_1)).toBe(2);
      const rows = await store.list(ORG_A);
      expect(rows.map((r) => [r.version, r.status])).toEqual([[1, 'decrypt_only'], [2, 'active']]);

      const newEnv = await keys.encrypt(ORG_A, 'byok_llm_key', 'new-secret', REC_2);
      expect(newEnv.startsWith('ek1.2.')).toBe(true);
      expect(await keys.decrypt(ORG_A, 'byok_llm_key', oldEnv, REC_1)).toBe('old-secret'); // still readable
      expect(await keys.decrypt(ORG_A, 'byok_llm_key', newEnv, REC_2)).toBe('new-secret');
    });

    it('isStale / reencrypt move old data to the active version without changing the plaintext', async () => {
      const { keys, rotation } = setup();
      const oldEnv = await keys.encrypt(ORG_A, 'byok_llm_key', 'v1-secret', REC_1);
      await rotation.rotateDek(ORG_A);
      expect(await keys.isStale(ORG_A, oldEnv)).toBe(true);
      const moved = await keys.reencrypt(ORG_A, 'byok_llm_key', oldEnv, REC_1);
      expect(moved.startsWith('ek1.2.')).toBe(true);
      expect(await keys.isStale(ORG_A, moved)).toBe(false);
      expect(await keys.decrypt(ORG_A, 'byok_llm_key', moved, REC_1)).toBe('v1-secret');
    });

    it('a concurrent rotation that lost the race changes nothing and reports null', async () => {
      const { rotation, keys, store } = setup();
      await keys.encrypt(ORG_A, 'byok_llm_key', 'x', REC_1);
      const real = store.rotateTo.bind(store);
      // The other replica rotates between our read and our write.
      store.rotateTo = async (row, expected, actor) => {
        await real({ ...row, version: row.version }, expected, actor);
        return real({ ...row, version: row.version + 1 }, expected, actor); // expected active no longer matches
      };
      expect(await rotation.rotateDek(ORG_A)).toBeNull();
      expect((await store.list(ORG_A)).filter((r) => r.status === 'active')).toHaveLength(1);
    });

    it('refuses to rotate an org that has no key or is shredded', async () => {
      const { rotation, keys, shred } = setup();
      expect(await code(rotation.rotateDek(ORG_A))).toBe('key_version_unknown');
      await keys.encrypt(ORG_A, 'byok_llm_key', 'x', REC_1);
      await shred.shredTenant(ORG_A, ORG_A, USER_1);
      expect(await code(rotation.rotateDek(ORG_A))).toBe('tenant_shredded');
    });
  });

  describe('KEK rotation (re-wrap without touching data)', () => {
    it('re-wraps every DEK under the new KEK; the data envelope is never rewritten and still decrypts', async () => {
      const v1 = randomBytes(32);
      const v2 = randomBytes(32);
      const store = new MemoryKeyStore();
      const config = testConfig();
      const keys1 = new TenantKeyService(store, new LocalDevKekProvider(new Map([['1', v1]]), '1'), config, Date.now);
      const env = await keys1.encrypt(ORG_A, 'byok_llm_key', 'kept-as-is', REC_1);
      const wrappedBefore = Buffer.from(store.rows[0]!.wrapped!);

      // Operator adds KEK version 2 and makes it current; version 1 stays loaded until the re-wrap has finished.
      const kek2 = new LocalDevKekProvider(new Map([['1', v1], ['2', v2]]), '2');
      const keys2 = new TenantKeyService(store, kek2, config, Date.now);
      const rotation2 = new KeyRotationService(store, kek2, config, keys2);
      expect(await store.orgsNeedingRewrap(kek2.current(), 10)).toEqual([ORG_A]);

      expect(await rotation2.rewrapOrg(ORG_A)).toBe(1);
      expect(store.rows[0]!.kekVersion).toBe('2');
      expect(store.rows[0]!.wrapped!.equals(wrappedBefore)).toBe(false); // the wrapped DEK changed...
      expect(await store.orgsNeedingRewrap(kek2.current(), 10)).toEqual([]);

      // ...the envelope string in the customer column was NOT touched, and it opens with ONLY KEK v2 loaded (v1 retired).
      const keys3 = new TenantKeyService(store, new LocalDevKekProvider(new Map([['2', v2]]), '2'), config, Date.now);
      expect(await keys3.decrypt(ORG_A, 'byok_llm_key', env, REC_1)).toBe('kept-as-is');
    });

    it('is idempotent and skips shredded rows', async () => {
      const { rotation, keys, shred } = setup();
      await keys.encrypt(ORG_A, 'byok_llm_key', 'x', REC_1);
      expect(await rotation.rewrapOrg(ORG_A)).toBe(0); // already on the current KEK
      await shred.shredTenant(ORG_A, ORG_A, USER_1);
      expect(await rotation.rewrapOrg(ORG_A)).toBe(0);
    });

    it('a removed old KEK version fails closed instead of guessing', async () => {
      const v1 = randomBytes(32);
      const store = new MemoryKeyStore();
      const cfg = testConfig({ dekCacheTtlMs: 0 });
      const keysOld = new TenantKeyService(store, new LocalDevKekProvider(new Map([['1', v1]]), '1'), cfg, Date.now);
      const env = await keysOld.encrypt(ORG_A, 'byok_llm_key', 'x', REC_1);
      const keysNew = new TenantKeyService(store, new LocalDevKekProvider(new Map([['2', randomBytes(32)]]), '2'), cfg, Date.now);
      expect(await code(keysNew.decrypt(ORG_A, 'byok_llm_key', env, REC_1))).toBe('kek_unavailable');
    });
  });

  describe('crypto-shredding', () => {
    it('after shredding, existing envelopes are unreadable even though the ciphertext is untouched', async () => {
      const { keys, shred, store } = setup();
      const env = await keys.encrypt(ORG_A, 'byok_llm_key', 'to-be-destroyed', REC_1);
      const res = await shred.shredTenant(ORG_A, ORG_A, USER_1);
      expect(res.versionsDestroyed).toBe(1);
      expect(res.kmsKeyDestructionScheduled).toBe(false); // local-dev / shared KEK: honest, no tenant KMS key to destroy
      expect(store.rows.every((r) => r.status === 'shredded' && r.wrapped === null)).toBe(true);
      expect(store.secretsDeleted).toContain(ORG_A);
      // The SAME process had the DEK cached: shredding must evict it, so this fails now, not after the TTL.
      expect(await code(keys.decrypt(ORG_A, 'byok_llm_key', env, REC_1))).toBe('tenant_shredded');
    });

    it('a shredded tenant cannot silently get a new key (no resurrection)', async () => {
      const { keys, shred } = setup();
      await keys.encrypt(ORG_A, 'byok_llm_key', 'x', REC_1);
      await shred.shredTenant(ORG_A, ORG_A, USER_1);
      expect(await code(keys.encrypt(ORG_A, 'byok_llm_key', 'new data', REC_2))).toBe('tenant_shredded');
    });

    it('shredding one org leaves other orgs readable; shredding twice is a no-op', async () => {
      const { keys, shred } = setup();
      await keys.encrypt(ORG_A, 'byok_llm_key', 'a', REC_1);
      const envB = await keys.encrypt(ORG_B, 'byok_llm_key', 'b', REC_2);
      await shred.shredTenant(ORG_A, ORG_A, USER_1);
      expect((await shred.shredTenant(ORG_A, ORG_A, USER_1)).versionsDestroyed).toBe(0);
      expect(await keys.decrypt(ORG_B, 'byok_llm_key', envB, REC_2)).toBe('b');
    });

    it('requires the confirmation org id to match', async () => {
      const { shred } = setup();
      expect(await code(shred.shredTenant(ORG_A, ORG_B, USER_1))).toBe('invalid_input');
    });

    it('destroys a per-tenant KMS key when the provider supports it, and reports it', async () => {
      const { keys, store } = setup();
      const destroyed: string[] = [];
      const kek = { ...newLocalKek(), destroyTenantKek: async (o: string) => { destroyed.push(o); return true; } } as never;
      const shred = new TenantShredService(store, kek, keys);
      await keys.encrypt(ORG_A, 'byok_llm_key', 'x', REC_1);
      expect((await shred.shredTenant(ORG_A, ORG_A, USER_1)).kmsKeyDestructionScheduled).toBe(true);
      expect(destroyed).toEqual([ORG_A]);
    });
  });

  it('first-key race: when another writer wins, we use THEIR key and still round-trip', async () => {
    const { keys, store } = setup();
    store.loseNextCreate = true; // the store inserts a competing version 1, then reports a lost race
    // The competing row wraps a DEK we do not have, so the first attempt reloads and must unwrap the winner's row.
    // Build the winner properly: wrap a known DEK with the same KEK.
    const kek = (keys as unknown as { kek: LocalDevKekProvider }).kek;
    const winnerDek = randomBytes(32);
    const w = await kek.wrap(winnerDek, { orgId: ORG_A, dekVersion: 1 });
    const original = store.createFirst.bind(store);
    store.createFirst = async (row, actor) => original({ ...row, wrapped: w.blob }, actor);
    const env = await keys.encrypt(ORG_A, 'byok_llm_key', 'raced', REC_1);
    expect(store.rows.filter((r) => r.orgId === ORG_A)).toHaveLength(1);
    expect(await keys.decrypt(ORG_A, 'byok_llm_key', env, REC_1)).toBe('raced');
  });

  it('DEK cache expires after the TTL (a key shredded in another process stops working within the TTL)', async () => {
    let t = 1_000_000;
    const { keys, store } = setup({ now: () => t, ttlMs: 60_000 });
    const env = await keys.encrypt(ORG_A, 'byok_llm_key', 'x', REC_1);
    // Another replica shreds: only the DB changes, THIS process still has the DEK cached.
    await store.shred(ORG_A);
    expect(await keys.decrypt(ORG_A, 'byok_llm_key', env, REC_1)).toBe('x'); // within TTL: documented limitation
    t += 61_000;
    expect(await code(keys.decrypt(ORG_A, 'byok_llm_key', env, REC_1))).toBe('tenant_shredded');
  });

  it('rejects a non-UUID org id before any lookup', async () => {
    const { keys } = setup();
    expect(await code(keys.encrypt('1 OR 1=1', 'byok_llm_key', 'x'))).toBe('invalid_input');
  });
});

describe('KeyRotationService.runOnce', () => {
  it('rotates DEKs older than the max age, skips fresh ones, and a second run does nothing', async () => {
    const { keys, rotation, store } = setup();
    await keys.encrypt(ORG_A, 'byok_llm_key', 'x', REC_1);
    await keys.encrypt(ORG_B, 'byok_llm_key', 'y', REC_2);
    store.rows.find((r) => r.orgId === ORG_A)!.createdAt = new Date(Date.now() - 100 * 86_400_000); // older than 90 days
    expect(await rotation.runOnce()).toMatchObject({ rotatedOrgs: 1, failedOrgs: 0 });
    expect((await store.list(ORG_A)).map((r) => r.status)).toEqual(['decrypt_only', 'active']);
    expect((await store.list(ORG_B)).map((r) => r.status)).toEqual(['active']);
    expect(await rotation.runOnce()).toMatchObject({ rotatedOrgs: 0, rewrappedKeys: 0 });
  });

  it('one failing org does not stop the batch and the failure is counted', async () => {
    const { keys, rotation, store } = setup();
    await keys.encrypt(ORG_A, 'byok_llm_key', 'x', REC_1);
    await keys.encrypt(ORG_B, 'byok_llm_key', 'y', REC_2);
    for (const r of store.rows) r.createdAt = new Date(Date.now() - 100 * 86_400_000);
    const real = store.rotateTo.bind(store);
    store.rotateTo = async (row, expected, actor) => {
      if (row.orgId === ORG_A) throw new Error('boom');
      return real(row, expected, actor);
    };
    expect(await rotation.runOnce()).toMatchObject({ rotatedOrgs: 1, failedOrgs: 1 });
  });
});
