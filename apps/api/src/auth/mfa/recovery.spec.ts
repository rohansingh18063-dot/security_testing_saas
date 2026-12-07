import { deriveKey, KEY_INFO_RECOVERY } from './crypto';
import { generateRecoveryCode, generateRecoveryCodes, hashRecoveryCode, normalizeRecoveryCode } from './recovery';

const KEY = deriveKey(Buffer.alloc(32, 7), KEY_INFO_RECOVERY); // fake test key

describe('recovery codes', () => {
  it('generates 10 unique codes shaped xxxx-xxxx-xxxx-xxxx-xxxx (80 bits of hex)', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[0-9a-f]{4}(-[0-9a-f]{4}){4}$/);
  });

  it('normalizes case, dashes and spaces, and rejects anything else', () => {
    expect(normalizeRecoveryCode('ABCD-1234-abcd-1234-ABCD')).toBe('abcd1234abcd1234abcd');
    expect(normalizeRecoveryCode(' abcd 1234 abcd 1234 abcd ')).toBe('abcd1234abcd1234abcd');
    expect(normalizeRecoveryCode('abcd-1234')).toBeNull();
    expect(normalizeRecoveryCode('zzzz-1234-abcd-1234-abcd')).toBeNull();
  });

  it('hashes to 32 bytes, deterministically, ignoring formatting, and differs per key and code', () => {
    const code = generateRecoveryCode();
    const h = hashRecoveryCode(code, KEY)!;
    expect(h).toHaveLength(32);
    expect(h.equals(hashRecoveryCode(code.toUpperCase().replace(/-/g, ' '), KEY)!)).toBe(true);
    expect(h.equals(hashRecoveryCode(code, Buffer.alloc(32, 9))!)).toBe(false);
    expect(h.equals(hashRecoveryCode(generateRecoveryCode(), KEY)!)).toBe(false);
    expect(hashRecoveryCode('garbage', KEY)).toBeNull();
  });

  it('does not contain the plaintext code in its stored hash', () => {
    const code = generateRecoveryCode();
    const h = hashRecoveryCode(code, KEY)!;
    expect(h.toString('hex')).not.toContain(code.replace(/-/g, ''));
  });

  // Single use is enforced by auth_mfa_use_recovery (UPDATE ... WHERE used_at IS NULL).
  // This models those semantics over the real hash function; the SQL itself is covered by the
  // integration tests once a database is available.
  it('a code hash can be consumed once and only once (model of the SQL semantics)', () => {
    const codes = generateRecoveryCodes();
    const unused = new Set(codes.map((c) => hashRecoveryCode(c, KEY)!.toString('hex')));
    const use = (c: string) => {
      const h = hashRecoveryCode(c, KEY)?.toString('hex');
      return h !== undefined && unused.delete(h);
    };
    expect(use(codes[0]!)).toBe(true);
    expect(use(codes[0]!)).toBe(false);
    expect(use(codes[1]!.toUpperCase())).toBe(true);
  });
});
