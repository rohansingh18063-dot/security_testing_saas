import { signChallenge, verifyChallenge } from '../auth/mfa/challenge';
import { ENROL_TTL_MS, signEnrolToken, verifyEnrolToken } from './enrol-token';

// Fake keys only. Written, not run.
const KEY = Buffer.alloc(32, 3);
const P = { userId: '22222222-2222-4222-8222-222222222222', orgId: '11111111-1111-4111-8111-111111111111', role: 'member' as const, via: 'password' as const };
const T0 = 1_800_000_000_000;

describe('enrol token', () => {
  it('round-trips and carries the claims', () => {
    const c = verifyEnrolToken(KEY, signEnrolToken(KEY, P, T0), T0 + 1000);
    expect(c).toMatchObject({ userId: P.userId, orgId: P.orgId, role: 'member', via: 'password', typ: 'mfa_enrol' });
  });
  it('expires after 10 minutes', () => {
    const t = signEnrolToken(KEY, P, T0);
    expect(verifyEnrolToken(KEY, t, T0 + ENROL_TTL_MS - 1)).not.toBeNull();
    expect(verifyEnrolToken(KEY, t, T0 + ENROL_TTL_MS)).toBeNull();
  });
  it('rejects tampering with the payload or the signature, and a different key', () => {
    const t = signEnrolToken(KEY, P, T0);
    const [body, sig] = t.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), role: 'owner' })).toString('base64url');
    expect(verifyEnrolToken(KEY, `${forged}.${sig}`, T0)).toBeNull();
    expect(verifyEnrolToken(KEY, `${body}.${sig.slice(0, -2)}AA`, T0)).toBeNull();
    expect(verifyEnrolToken(Buffer.alloc(32, 4), t, T0)).toBeNull();
  });
  it('rejects garbage without throwing', () => {
    for (const t of ['', 'x', 'a.b', 'a.b.c', '....']) expect(verifyEnrolToken(KEY, t, T0)).toBeNull();
  });
  it('a login challenge can NEVER be used as an enrol token, and an enrol token can NEVER be a login challenge', () => {
    const challenge = signChallenge(KEY, { userId: P.userId, orgId: P.orgId, role: 'member' }, T0);
    expect(verifyEnrolToken(KEY, challenge, T0 + 1)).toBeNull();
    const enrol = signEnrolToken(KEY, P, T0);
    expect(verifyChallenge(KEY, enrol, T0 + 1)).toBeNull();
  });
});
