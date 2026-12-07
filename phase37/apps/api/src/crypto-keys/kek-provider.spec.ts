import { randomBytes } from 'node:crypto';
import { CRYPTO_KEYS_CONFIG, loadCryptoKeysConfig } from './crypto-keys.config';
import { CryptoKeysError } from './crypto-keys.errors';
import { CloudKmsKekProvider, LocalDevKekProvider, UnwiredKmsClient } from './kek-provider';
import type { KmsClient } from './kek-provider';
import { ORG_A, ORG_B } from './testing/fixtures';

const rejects = async (p: Promise<unknown>, code: string) => {
  await expect(p).rejects.toMatchObject({ code });
};
const b64 = () => randomBytes(32).toString('base64');

describe('LocalDevKekProvider', () => {
  it('wraps and unwraps; the wrap is bound to org and DEK version', async () => {
    const kek = new LocalDevKekProvider(new Map([['1', randomBytes(32)]]), '1');
    const dek = randomBytes(32);
    const w = await kek.wrap(dek, { orgId: ORG_A, dekVersion: 1 });
    expect((await kek.unwrap(w, { orgId: ORG_A, dekVersion: 1 })).equals(dek)).toBe(true);
    await rejects(kek.unwrap(w, { orgId: ORG_B, dekVersion: 1 }), 'decrypt_failed');
    await rejects(kek.unwrap(w, { orgId: ORG_A, dekVersion: 2 }), 'decrypt_failed');
  });

  it('refuses a short key and an unknown current version', () => {
    expect(() => new LocalDevKekProvider(new Map([['1', randomBytes(16)]]), '1')).toThrow(CryptoKeysError);
    expect(() => new LocalDevKekProvider(new Map([['1', randomBytes(32)]]), '9')).toThrow(CryptoKeysError);
  });

  it('two wraps of the same DEK differ (fresh nonce each time)', async () => {
    const kek = new LocalDevKekProvider(new Map([['1', randomBytes(32)]]), '1');
    const dek = randomBytes(32);
    const a = await kek.wrap(dek, { orgId: ORG_A, dekVersion: 1 });
    const b = await kek.wrap(dek, { orgId: ORG_A, dekVersion: 1 });
    expect(a.blob.equals(b.blob)).toBe(false);
  });
});

describe('CloudKmsKekProvider', () => {
  function fakeKms() {
    const calls: { op: string; keyId: string; context: Record<string, string> }[] = [];
    const destroyed: string[] = [];
    // Fake "KMS": XOR-free identity with context check, enough to prove the adapter passes org-bound context.
    const store = new Map<string, { plain: Buffer; context: string }>();
    const client: KmsClient = {
      async encrypt(keyId, plaintext, context) {
        calls.push({ op: 'encrypt', keyId, context });
        const id = randomBytes(8).toString('hex');
        store.set(id, { plain: Buffer.from(plaintext), context: JSON.stringify(context) });
        return { ciphertext: Buffer.from(id), keyVersion: 'v7' };
      },
      async decrypt(keyId, ciphertext, context) {
        calls.push({ op: 'decrypt', keyId, context });
        const e = store.get(ciphertext.toString());
        if (!e || e.context !== JSON.stringify(context)) throw new CryptoKeysError('decrypt_failed', 'decryption failed');
        return Buffer.from(e.plain);
      },
      async ensureKey() {},
      async scheduleKeyDestruction(keyId) {
        destroyed.push(keyId);
      },
    };
    return { client, calls, destroyed };
  }

  it('shared mode: one key id, org + dek version in the encryption context, no tenant key destruction', async () => {
    const { client, calls } = fakeKms();
    const kek = new CloudKmsKekProvider(client, 'alias/platform-kek', 'shared');
    const dek = randomBytes(32);
    const w = await kek.wrap(dek, { orgId: ORG_A, dekVersion: 3 });
    expect(w).toMatchObject({ kekId: 'alias/platform-kek', kekVersion: 'v7' });
    expect(calls[0]!.context).toEqual({ purpose: 'tenant-dek', org: ORG_A, dek: '3' });
    expect((await kek.unwrap(w, { orgId: ORG_A, dekVersion: 3 })).equals(dek)).toBe(true);
    await rejects(kek.unwrap(w, { orgId: ORG_B, dekVersion: 3 }), 'decrypt_failed');
    expect(await kek.destroyTenantKek(ORG_A)).toBe(false);
  });

  it('per_tenant mode: key id contains the org, a row pointing at another org\'s key is refused, destruction is scheduled', async () => {
    const { client, destroyed } = fakeKms();
    const kek = new CloudKmsKekProvider(client, 'alias/tenant-{orgId}', 'per_tenant');
    const w = await kek.wrap(randomBytes(32), { orgId: ORG_A, dekVersion: 1 });
    expect(w.kekId).toBe(`alias/tenant-${ORG_A}`);
    await rejects(kek.unwrap({ ...w, kekId: `alias/tenant-${ORG_B}` }, { orgId: ORG_A, dekVersion: 1 }), 'decrypt_failed');
    expect(await kek.destroyTenantKek(ORG_A)).toBe(true);
    expect(destroyed).toEqual([`alias/tenant-${ORG_A}`]);
  });

  it('refuses a non-UUID org id (no template injection)', async () => {
    const { client } = fakeKms();
    const kek = new CloudKmsKekProvider(client, 'alias/tenant-{orgId}', 'per_tenant');
    await rejects(kek.wrap(randomBytes(32), { orgId: '../../other', dekVersion: 1 }), 'invalid_input');
  });

  it('an unwired KMS client fails closed (never falls back to local keys)', async () => {
    const kek = new CloudKmsKekProvider(new UnwiredKmsClient(), 'alias/x', 'shared');
    await rejects(kek.wrap(randomBytes(32), { orgId: ORG_A, dekVersion: 1 }), 'kek_unavailable');
  });
});

describe('loadCryptoKeysConfig', () => {
  const base = { LOCAL_KEK_KEYS: `1:${b64()}` } as NodeJS.ProcessEnv;

  it('local-dev works outside production and picks the highest version as current', () => {
    const cfg = loadCryptoKeysConfig({ ...base, LOCAL_KEK_KEYS: `1:${b64()},2:${b64()}`, NODE_ENV: 'development' } as NodeJS.ProcessEnv);
    expect(cfg.provider).toBe('local-dev');
    expect(cfg.local!.current).toBe('2');
    expect(cfg.dekCacheTtlMs).toBe(300_000);
  });

  it('refuses local-dev in production', () => {
    expect(() => loadCryptoKeysConfig({ ...base, NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toThrow(/not allowed when NODE_ENV=production/);
  });

  it('errors name the variable and never echo the value', () => {
    const secretish = 'NOT-BASE64-FAKE-VALUE-123';
    try {
      loadCryptoKeysConfig({ LOCAL_KEK_KEYS: `1:${secretish}` } as NodeJS.ProcessEnv);
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as Error).message).toContain('LOCAL_KEK_KEYS');
      expect((e as Error).message).not.toContain(secretish);
    }
    expect(() => loadCryptoKeysConfig({ LOCAL_KEK_KEYS: `1:${randomBytes(16).toString('base64')}` } as NodeJS.ProcessEnv)).toThrow(/32 bytes/);
  });

  it('validates cloud-kms settings and numeric bounds', () => {
    expect(() => loadCryptoKeysConfig({ KEY_PROVIDER: 'cloud-kms' } as NodeJS.ProcessEnv)).toThrow(/KMS_KEY_ID/);
    expect(() => loadCryptoKeysConfig({ KEY_PROVIDER: 'cloud-kms', KMS_KEY_ID: 'k', KMS_KEY_MODE: 'per_tenant' } as NodeJS.ProcessEnv)).toThrow(/\{orgId\}/);
    expect(loadCryptoKeysConfig({ KEY_PROVIDER: 'cloud-kms', KMS_KEY_ID: 'alias/k' } as NodeJS.ProcessEnv).kms).toEqual({ keyId: 'alias/k', mode: 'shared' });
    expect(() => loadCryptoKeysConfig({ ...base, CRYPTO_DEK_MAX_AGE_DAYS: '0' } as NodeJS.ProcessEnv)).toThrow(/CRYPTO_DEK_MAX_AGE_DAYS/);
    expect(() => loadCryptoKeysConfig({ ...base, KEY_PROVIDER: 'plaintext' } as NodeJS.ProcessEnv)).toThrow(/KEY_PROVIDER/);
  });

  it('exports its DI token', () => {
    expect(typeof CRYPTO_KEYS_CONFIG).toBe('symbol');
  });
});
