import { createHmac, timingSafeEqual } from 'node:crypto';
import { deriveKey, KEY_INFO_CHALLENGE } from './crypto';

/**
 * Short-lived login challenge issued after the password step when the user has MFA enabled.
 * Format: base64url(JSON payload) "." base64url(HMAC-SHA256). Stateless, so it can be replayed
 * inside its 5 minute life; that is acceptable because it only proves "password was correct"
 * and the second step is protected by TOTP step replay blocking plus an attempt limiter.
 *
 * `role` is carried in addition to the contract fields {userId, orgId, exp, typ} so the second
 * step can open the session without another lookup. It is covered by the signature.
 */

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export type ChallengePayload = {
  userId: string;
  orgId: string;
  role: 'owner' | 'member';
  exp: number; // epoch ms
  typ: 'mfa';
};

const b64u = (b: Buffer) => b.toString('base64url');

function sign(master: Buffer, body: string): Buffer {
  return createHmac('sha256', deriveKey(master, KEY_INFO_CHALLENGE)).update(body).digest();
}

export function signChallenge(
  master: Buffer,
  p: { userId: string; orgId: string; role: 'owner' | 'member' },
  now: number = Date.now(),
): string {
  const payload: ChallengePayload = { ...p, exp: now + CHALLENGE_TTL_MS, typ: 'mfa' };
  const body = b64u(Buffer.from(JSON.stringify(payload), 'utf8'));
  return `${body}.${b64u(sign(master, body))}`;
}

/** Returns the payload, or null for any problem (malformed, bad signature, wrong type, expired). */
export function verifyChallenge(master: Buffer, token: string, now: number = Date.now()): ChallengePayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts as [string, string];
  const expected = sign(master, body);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<ChallengePayload>;
    if (
      p.typ !== 'mfa' ||
      typeof p.userId !== 'string' ||
      typeof p.orgId !== 'string' ||
      (p.role !== 'owner' && p.role !== 'member') ||
      typeof p.exp !== 'number' ||
      p.exp <= now
    ) {
      return null;
    }
    return p as ChallengePayload;
  } catch {
    return null;
  }
}
