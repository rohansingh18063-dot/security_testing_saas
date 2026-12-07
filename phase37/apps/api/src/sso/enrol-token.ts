import { createHmac, timingSafeEqual } from 'node:crypto';
import { deriveKey } from '../auth/mfa/crypto';

/**
 * Short-lived proof that a first factor succeeded (password or SSO) for a member who must enrol in two-factor
 * BEFORE any session exists. It lets the web app call the two enrolment endpoints without a cookie.
 *
 * It is signed with an HMAC key derived from MFA_ENCRYPTION_KEY under its OWN label, and carries typ
 * 'mfa_enrol', so it can never be accepted as a login challenge (different key AND different typ) and a login
 * challenge can never be accepted here. 10 minute life. It grants nothing except "enrol your own two-factor";
 * the session is only opened after a TOTP code from the freshly enrolled secret verifies.
 */
export const KEY_INFO_ENROL = 'audit-saas/mfa/enrol-token-hmac/v1';
export const ENROL_TTL_MS = 10 * 60 * 1000;

export type EnrolClaims = {
  userId: string;
  orgId: string;
  role: 'owner' | 'member';
  via: 'password' | 'sso';
  exp: number;
  typ: 'mfa_enrol';
};

const b64u = (b: Buffer) => b.toString('base64url');
const mac = (master: Buffer, body: string) => createHmac('sha256', deriveKey(master, KEY_INFO_ENROL)).update(body).digest();

export function signEnrolToken(
  master: Buffer,
  p: Pick<EnrolClaims, 'userId' | 'orgId' | 'role' | 'via'>,
  now: number = Date.now(),
): string {
  const claims: EnrolClaims = { ...p, exp: now + ENROL_TTL_MS, typ: 'mfa_enrol' };
  const body = b64u(Buffer.from(JSON.stringify(claims), 'utf8'));
  return `${body}.${b64u(mac(master, body))}`;
}

/** Claims, or null for ANY problem (malformed, bad signature, wrong type, expired). */
export function verifyEnrolToken(master: Buffer, token: string, now: number = Date.now()): EnrolClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts as [string, string];
  const expected = mac(master, body);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<EnrolClaims>;
    if (
      c.typ !== 'mfa_enrol' ||
      typeof c.userId !== 'string' ||
      typeof c.orgId !== 'string' ||
      (c.role !== 'owner' && c.role !== 'member') ||
      (c.via !== 'password' && c.via !== 'sso') ||
      typeof c.exp !== 'number' ||
      c.exp <= now
    ) {
      return null;
    }
    return c as EnrolClaims;
  } catch {
    return null;
  }
}
