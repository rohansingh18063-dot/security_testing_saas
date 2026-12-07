import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * TOTP (RFC 6238) over HOTP (RFC 4226), HMAC-SHA1, 6 digits, 30 s step, implemented with
 * node:crypto only. SHA-1 is what authenticator apps universally support; HMAC-SHA1 is not
 * affected by the collision attacks on plain SHA-1.
 */

export const TOTP_PERIOD_S = 30;
export const TOTP_DIGITS = 6;
/** Accept the previous, current and next step to tolerate clock drift (+-30 s). */
export const TOTP_WINDOW = 1;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 without padding (what otpauth:// URIs and authenticator apps expect). */
export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1; // keep only unconsumed bits so `value` never overflows
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Tolerant decode: case-insensitive, ignores spaces, dashes and '=' padding. Throws on other characters. */
export function base32Decode(input: string): Buffer {
  const clean = input.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('invalid base32 character');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
      value &= (1 << bits) - 1;
    }
  }
  return Buffer.from(out);
}

/** 160-bit random secret (RFC 4226 recommends >= 128, 160 preferred). */
export function generateTotpSecret(): Buffer {
  return randomBytes(20);
}

/** HOTP value for a counter, as a zero-padded decimal string of `digits` digits. */
export function hotp(secret: Buffer, counter: number, digits: number = TOTP_DIGITS): string {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new Error('invalid counter');
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(msg).digest();
  // Dynamic truncation (RFC 4226 section 5.3).
  const offset = mac[mac.length - 1]! & 0x0f;
  const bin =
    ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** The TOTP time step (counter) for a Unix time in milliseconds. */
export function totpStep(nowMs: number, periodS: number = TOTP_PERIOD_S): number {
  return Math.floor(nowMs / 1000 / periodS);
}

export function totp(
  secret: Buffer,
  nowMs: number,
  digits: number = TOTP_DIGITS,
  periodS: number = TOTP_PERIOD_S,
): string {
  return hotp(secret, totpStep(nowMs, periodS), digits);
}

/** Constant-time string equality (length leak only, which is public here: codes are fixed length). */
export function constantTimeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/**
 * Checks `code` against steps now-window..now+window. Returns the MATCHED STEP (the caller must
 * then atomically consume it to block replay) or null. All window steps are always evaluated,
 * with no early exit, so timing does not reveal which step (if any) matched.
 */
export function verifyTotp(
  secret: Buffer,
  code: string,
  nowMs: number,
  window: number = TOTP_WINDOW,
): number | null {
  if (!/^[0-9]{6}$/.test(code)) return null;
  const current = totpStep(nowMs);
  let matched: number | null = null;
  for (let off = -window; off <= window; off++) {
    const step = current + off;
    if (step < 0) continue;
    if (constantTimeEqual(hotp(secret, step), code)) matched = step;
  }
  return matched;
}

/** otpauth:// provisioning URI (Google Authenticator "Key URI" format). */
export function otpauthUri(issuer: string, account: string, secretBase32: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_S),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
