import { randomBytes } from 'node:crypto';
import { decryptSecret, deriveKey, encryptSecret, KEY_INFO_CHALLENGE, KEY_INFO_RECOVERY, parseMasterKey } from './crypto';

const KEY = Buffer.alloc(32, 7); // fake test key
const USER = '11111111-1111-4111-8111-111111111111';

describe('encryptSecret / decryptSecret', () => {
  it('round-trips and lays out iv(12) | ciphertext | tag(16)', () => {
    const secret = randomBytes(20);
    const blob = encryptSecret(secret, KEY, USER);
    expect(blob.length).toBe(12 + 20 + 16);
    expect(decryptSecret(blob, KEY, USER).equals(secret)).toBe(true);
  });

  it('uses a fresh IV every time', () => {
    const s = randomBytes(20);
    expect(encryptSecret(s, KEY).equals(encryptSecret(s, KEY))).toBe(false);
  });

  it('detects tampering in the IV, ciphertext and tag', () => {
    const blob = encryptSecret(randomBytes(20), KEY, USER);
    for (const i of [0, 12, blob.length - 1]) {
      const bad = Buffer.from(blob);
      bad[i] = bad[i]! ^ 1;
      expect(() => decryptSecret(bad, KEY, USER)).toThrow('mfa secret decryption failed');
    }
  });

  it('fails with the wrong key, the wrong user binding and truncated input', () => {
    const blob = encryptSecret(randomBytes(20), KEY, USER);
    expect(() => decryptSecret(blob, Buffer.alloc(32, 8), USER)).toThrow();
    expect(() => decryptSecret(blob, KEY, '22222222-2222-4222-8222-222222222222')).toThrow();
    expect(() => decryptSecret(blob.subarray(0, 20), KEY, USER)).toThrow();
  });

  it('never puts the plaintext in the error message', () => {
    const secret = Buffer.from('super-secret-totp-seed');
    const blob = encryptSecret(secret, KEY);
    blob[15] = blob[15]! ^ 1;
    try {
      decryptSecret(blob, KEY);
    } catch (e) {
      expect((e as Error).message).not.toContain('super-secret');
    }
  });
});

describe('parseMasterKey', () => {
  it('accepts base64 of exactly 32 bytes', () => {
    expect(parseMasterKey(KEY.toString('base64')).equals(KEY)).toBe(true);
  });

  it('rejects missing, short, long and non-base64 values without echoing them', () => {
    expect(() => parseMasterKey(undefined)).toThrow(/not set/);
    expect(() => parseMasterKey(Buffer.alloc(16).toString('base64'))).toThrow(/32 bytes/);
    expect(() => parseMasterKey(Buffer.alloc(33).toString('base64'))).toThrow(/32 bytes/);
    expect(() => parseMasterKey('not base64 !!')).toThrow(/base64/);
  });
});

describe('deriveKey', () => {
  it('is deterministic, 32 bytes, and distinct per label and from the master', () => {
    const a = deriveKey(KEY, KEY_INFO_RECOVERY);
    expect(a.length).toBe(32);
    expect(a.equals(deriveKey(KEY, KEY_INFO_RECOVERY))).toBe(true);
    expect(a.equals(deriveKey(KEY, KEY_INFO_CHALLENGE))).toBe(false);
    expect(a.equals(KEY)).toBe(false);
  });
});
