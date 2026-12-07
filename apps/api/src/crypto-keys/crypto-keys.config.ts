import { CryptoKeysError } from './crypto-keys.errors';

/**
 * Env-driven configuration for envelope encryption. Errors name the variable only, never its value (a KEK is a secret).
 *
 *  KEY_PROVIDER                  'local-dev' (default) | 'cloud-kms'.
 *  LOCAL_KEK_KEYS                local-dev only (defaults to a fake key when NODE_ENV is development or test). "1:<base64 of 32 bytes>[,2:<...>]". Refused when NODE_ENV=production.
 *  LOCAL_KEK_CURRENT             local-dev only. Version that wraps new DEKs (default: the highest listed).
 *  KMS_KEY_ID                    cloud-kms: provider key id/alias. In per_tenant mode it must contain "{orgId}".
 *  KMS_KEY_MODE                  'shared' (one KEK, org id bound as encryption context; default) |
 *                                'per_tenant' (one KMS key per org; destroying it makes shredding survive backups).
 *  CRYPTO_DEK_CACHE_TTL_SECONDS  0..3600, default 300. Also the longest a shredded key can stay usable in ANOTHER process.
 *  CRYPTO_DEK_MAX_AGE_DAYS       1..3650, default 90. The rotation job rotates an active DEK older than this.
 *  CRYPTO_ROTATION_BATCH         1..500, default 50 orgs per rotation job run.
 */
/** 32 bytes of ASCII zeros, base64. Public and fake on purpose; refused in production by the check above it. */
export const DEV_FAKE_KEK = '1:MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=';
export type KeyProviderKind = 'local-dev' | 'cloud-kms';
export type KmsKeyMode = 'shared' | 'per_tenant';

export interface CryptoKeysConfig {
  provider: KeyProviderKind;
  local?: { keys: Map<string, Buffer>; current: string };
  kms?: { keyId: string; mode: KmsKeyMode };
  dekCacheTtlMs: number;
  dekMaxAgeDays: number;
  rotationBatch: number;
}

export const CRYPTO_KEYS_CONFIG = Symbol('CRYPTO_KEYS_CONFIG');

function intIn(env: NodeJS.ProcessEnv, name: string, def: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw) return def;
  if (!/^\d+$/.test(raw)) throw new CryptoKeysError('kek_config_invalid', `${name} must be a whole number`);
  const n = Number(raw);
  if (n < min || n > max) throw new CryptoKeysError('kek_config_invalid', `${name} must be between ${min} and ${max}`);
  return n;
}

export function loadCryptoKeysConfig(env: NodeJS.ProcessEnv = process.env): CryptoKeysConfig {
  const provider = (env.KEY_PROVIDER?.trim() || 'local-dev') as KeyProviderKind;
  if (provider !== 'local-dev' && provider !== 'cloud-kms') {
    throw new CryptoKeysError('kek_config_invalid', 'KEY_PROVIDER must be local-dev or cloud-kms');
  }
  const base = {
    dekCacheTtlMs: intIn(env, 'CRYPTO_DEK_CACHE_TTL_SECONDS', 300, 0, 3600) * 1000,
    dekMaxAgeDays: intIn(env, 'CRYPTO_DEK_MAX_AGE_DAYS', 90, 1, 3650),
    rotationBatch: intIn(env, 'CRYPTO_ROTATION_BATCH', 50, 1, 500),
  };

  if (provider === 'local-dev') {
    // A KEK in an env var is fine on a laptop and wrong in production: refuse rather than silently weaken protection.
    if (env.NODE_ENV === 'production') {
      throw new CryptoKeysError('kek_config_invalid', 'KEY_PROVIDER=local-dev is not allowed when NODE_ENV=production');
    }
    // Dev/test only (production already refused above): an obviously fake, committed key so the stack boots with no setup.
    // Anything encrypted with it is not secret. Set LOCAL_KEK_KEYS to your own value to avoid this.
    const devLike = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
    const raw = env.LOCAL_KEK_KEYS?.trim() || (devLike ? DEV_FAKE_KEK : undefined);
    if (!raw) throw new CryptoKeysError('kek_config_invalid', 'LOCAL_KEK_KEYS is required for the local-dev provider');
    const keys = new Map<string, Buffer>();
    for (const entry of raw.split(',')) {
      const m = /^(\d{1,6}):([A-Za-z0-9+/_-]+={0,2})$/.exec(entry.trim());
      const key = m ? Buffer.from(m[2]!, 'base64') : null;
      if (!m || !key || key.length !== 32) throw new CryptoKeysError('kek_config_invalid', 'LOCAL_KEK_KEYS entries must be <version>:<base64 of 32 bytes>');
      keys.set(m[1]!, key);
    }
    const highest = [...keys.keys()].sort((a, b) => Number(b) - Number(a))[0]!;
    const current = env.LOCAL_KEK_CURRENT?.trim() || highest;
    if (!keys.has(current)) throw new CryptoKeysError('kek_config_invalid', 'LOCAL_KEK_CURRENT is not one of the LOCAL_KEK_KEYS versions');
    return { provider, local: { keys, current }, ...base };
  }

  const keyId = env.KMS_KEY_ID?.trim();
  if (!keyId || keyId.length > 300) throw new CryptoKeysError('kek_config_invalid', 'KMS_KEY_ID is required for the cloud-kms provider');
  const mode = (env.KMS_KEY_MODE?.trim() || 'shared') as KmsKeyMode;
  if (mode !== 'shared' && mode !== 'per_tenant') throw new CryptoKeysError('kek_config_invalid', 'KMS_KEY_MODE must be shared or per_tenant');
  if (mode === 'per_tenant' && !keyId.includes('{orgId}')) throw new CryptoKeysError('kek_config_invalid', 'KMS_KEY_ID must contain {orgId} in per_tenant mode');
  return { provider, kms: { keyId, mode }, ...base };
}
