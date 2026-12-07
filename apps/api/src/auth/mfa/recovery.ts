import { createHmac, randomBytes } from 'node:crypto';

export const RECOVERY_CODE_COUNT = 10;

/** 80 random bits as 20 hex chars, shown as xxxx-xxxx-xxxx-xxxx-xxxx. */
export function generateRecoveryCode(): string {
  return randomBytes(10).toString('hex').match(/.{4}/g)!.join('-');
}

export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, generateRecoveryCode);
}

/**
 * Canonical form used for hashing: lower-case, dashes and whitespace removed. Returns null when
 * the input cannot be a recovery code, so callers can reject without any hashing or DB work.
 */
export function normalizeRecoveryCode(input: string): string | null {
  const c = input.replace(/[\s-]/g, '').toLowerCase();
  return /^[0-9a-f]{20}$/.test(c) ? c : null;
}

/**
 * HMAC-SHA256 (32 bytes) of the normalized code under the HKDF-derived recovery key. The codes
 * carry 80 bits of entropy, so a keyed fast hash is sufficient (no need for a slow KDF); the key
 * means a database leak alone cannot be used to confirm guesses offline.
 * Single use is enforced in SQL (auth_mfa_use_recovery marks the row used atomically).
 */
export function hashRecoveryCode(code: string, hmacKey: Buffer): Buffer | null {
  const n = normalizeRecoveryCode(code);
  if (!n) return null;
  return createHmac('sha256', hmacKey).update(n).digest();
}
