import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Key handling and secret encryption for MFA. Nothing here logs: errors never include
 * key material, plaintext or ciphertext.
 *
 * MFA_ENCRYPTION_KEY = 32 random bytes, base64. It is used directly as the AES-256-GCM key
 * for TOTP secrets; the recovery-code HMAC key and the login-challenge HMAC key are derived
 * from it with HKDF-SHA256 under distinct labels, so one key never serves two purposes.
 */

const IV_LEN = 12; // 96-bit IV, the GCM standard
const TAG_LEN = 16;

export const KEY_INFO_RECOVERY = 'audit-saas/mfa/recovery-hmac/v1';
export const KEY_INFO_CHALLENGE = 'audit-saas/mfa/login-challenge-hmac/v1';

/** Parses MFA_ENCRYPTION_KEY. Throws a clear, secret-free error when missing or not 32 bytes. */
export function parseMasterKey(b64: string | undefined | null): Buffer {
  if (!b64) throw new Error('MFA_ENCRYPTION_KEY is not set');
  // Node's base64 decoder is lenient; require canonical-looking input so typos fail loudly.
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(b64)) throw new Error('MFA_ENCRYPTION_KEY is not valid base64');
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) throw new Error('MFA_ENCRYPTION_KEY must decode to exactly 32 bytes');
  return key;
}

/** HKDF-SHA256 subkey (32 bytes). Empty salt: the master key is already uniformly random. */
export function deriveKey(master: Buffer, info: string): Buffer {
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), info, 32));
}

/**
 * Output layout: iv(12) | ciphertext | authTag(16). `aad` (we pass the user id) binds the
 * ciphertext to its owner, so a secret copied between rows fails authentication.
 */
export function encryptSecret(plaintext: Buffer, key: Buffer, aad?: string): Buffer {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LEN });
  if (aad !== undefined) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, ct, cipher.getAuthTag()]);
}

/** Throws a generic Error('mfa secret decryption failed') on any tampering, wrong key or wrong aad. */
export function decryptSecret(blob: Buffer, key: Buffer, aad?: string): Buffer {
  if (blob.length < IV_LEN + TAG_LEN + 1) throw new Error('mfa secret decryption failed');
  try {
    const iv = blob.subarray(0, IV_LEN);
    const tag = blob.subarray(blob.length - TAG_LEN);
    const ct = blob.subarray(IV_LEN, blob.length - TAG_LEN);
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LEN });
    if (aad !== undefined) decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    throw new Error('mfa secret decryption failed');
  }
}
