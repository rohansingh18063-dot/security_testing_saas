import { randomBytes } from 'node:crypto';
import { CryptoKeysError } from './crypto-keys.errors';
import { buildAad, decryptEnvelope, decryptEnvelopeToString, encryptEnvelope, parseEnvelope } from './envelope';
import { ORG_A, ORG_B, REC_1, REC_2 } from './testing/fixtures';

const dek = () => randomBytes(32);
const bind = (over: Partial<Parameters<typeof encryptEnvelope>[1]> = {}) => ({ orgId: ORG_A, purpose: 'byok_llm_key' as const, dekVersion: 1, recordId: REC_1, ...over });
const failsWith = (fn: () => unknown, code: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(CryptoKeysError);
    expect((e as CryptoKeysError).code).toBe(code);
    return;
  }
  throw new Error('expected a CryptoKeysError');
};

describe('envelope (AES-256-GCM, AAD binds org/purpose/version/record)', () => {
  it('round-trips and the ciphertext does not contain the plaintext', () => {
    const k = dek();
    const env = encryptEnvelope(k, bind(), 'sk-FAKE-0000-not-a-real-key');
    expect(env).not.toContain('sk-FAKE');
    expect(env.startsWith('ek1.1.')).toBe(true);
    expect(decryptEnvelopeToString(k, bind(), env)).toBe('sk-FAKE-0000-not-a-real-key');
  });

  it('draws a fresh nonce every time: 5,000 encryptions of the same plaintext never repeat one', () => {
    const k = dek();
    const nonces = new Set<string>();
    for (let i = 0; i < 5000; i++) nonces.add(encryptEnvelope(k, bind(), 'same').split('.')[2]!);
    expect(nonces.size).toBe(5000);
  });

  it('WRONG ORG in the AAD fails even with the correct key bytes', () => {
    const k = dek();
    const env = encryptEnvelope(k, bind({ orgId: ORG_A }), 'secret');
    failsWith(() => decryptEnvelope(k, bind({ orgId: ORG_B }), env), 'decrypt_failed');
  });

  it('wrong purpose, wrong record id and a missing record id all fail', () => {
    const k = dek();
    const env = encryptEnvelope(k, bind(), 'secret');
    failsWith(() => decryptEnvelope(k, bind({ purpose: 'mfa_secret' }), env), 'decrypt_failed');
    failsWith(() => decryptEnvelope(k, bind({ recordId: REC_2 }), env), 'decrypt_failed');
    failsWith(() => decryptEnvelope(k, bind({ recordId: undefined }), env), 'decrypt_failed');
  });

  it('a different key fails with the same generic error (no oracle on which part mismatched)', () => {
    const env = encryptEnvelope(dek(), bind(), 'secret');
    try {
      decryptEnvelope(dek(), bind(), env);
      throw new Error('should not decrypt');
    } catch (e) {
      expect((e as CryptoKeysError).message).toBe('decryption failed');
    }
  });

  it('tampering with ciphertext, tag or the version header fails', () => {
    const k = dek();
    const env = encryptEnvelope(k, bind(), 'secret');
    const p = env.split('.');
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    failsWith(() => decryptEnvelope(k, bind(), [p[0], p[1], p[2], flip(p[3]!), p[4]].join('.')), 'decrypt_failed');
    failsWith(() => decryptEnvelope(k, bind(), [p[0], p[1], p[2], p[3], flip(p[4]!)].join('.')), 'decrypt_failed');
    // Header says version 2 while the caller (who looked the key up) expects 1: refused, header is not trusted.
    failsWith(() => decryptEnvelope(k, bind(), [p[0], '2', p[2], p[3], p[4]].join('.')), 'decrypt_failed');
  });

  it('rejects malformed envelopes and bad inputs without decrypting', () => {
    for (const bad of ['', 'ek1.1.a.b', 'ek2.1.AAAA.AAAA.AAAA', 'ek1.0.AAAA.AAAA.AAAA', 'ek1.1.!!.AAAA.AAAA', 'x'.repeat(9000)]) {
      failsWith(() => parseEnvelope(bad), 'malformed_envelope');
    }
    failsWith(() => encryptEnvelope(Buffer.alloc(16), bind(), 'x'), 'invalid_input'); // not a 32-byte key
    failsWith(() => encryptEnvelope(dek(), bind({ orgId: 'not-a-uuid' }), 'x'), 'invalid_input');
    failsWith(() => encryptEnvelope(dek(), bind({ purpose: 'nope' as never }), 'x'), 'invalid_input');
  });

  it('AAD is case-insensitive for UUIDs and stable', () => {
    expect(buildAad(bind({ orgId: ORG_A.toUpperCase() })).equals(buildAad(bind()))).toBe(true);
  });
});
