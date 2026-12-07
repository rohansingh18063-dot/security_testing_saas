import { createHmac } from 'node:crypto';
import { InvalidStateError, STATE_TTL_SECONDS, StateService } from './state.service';

const USER = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const SECRET = 'test-only-fake-state-secret-0123456789-XXXX'; // obviously fake
const NOW = 1_800_000_000;

describe('StateService', () => {
  const original = process.env.GITHUB_STATE_SECRET;
  const svc = new StateService();
  beforeEach(() => {
    process.env.GITHUB_STATE_SECRET = SECRET;
  });
  afterAll(() => {
    if (original === undefined) delete process.env.GITHUB_STATE_SECRET;
    else process.env.GITHUB_STATE_SECRET = original;
  });

  // Builds a validly SIGNED state with arbitrary claims, to test the claim checks independently of the signature.
  const forge = (claims: Record<string, unknown>, secret = SECRET): string => {
    const part = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${part}.${createHmac('sha256', secret).update(part).digest().toString('base64url')}`;
  };

  it('round-trips for the same user and org', () => {
    const s = svc.sign({ userId: USER, orgId: ORG }, NOW);
    expect(() => svc.verify(s, { userId: USER, orgId: ORG }, NOW + 5)).not.toThrow();
  });

  it('produces a different state every time (nonce)', () => {
    expect(svc.sign({ userId: USER, orgId: ORG }, NOW)).not.toBe(svc.sign({ userId: USER, orgId: ORG }, NOW));
  });

  it('rejects a tampered payload (signature no longer matches)', () => {
    const s = svc.sign({ userId: USER, orgId: ORG }, NOW);
    const [, sig] = s.split('.');
    const evil = Buffer.from(JSON.stringify({ v: 1, u: OTHER, o: ORG, n: 'x', exp: NOW + 9999 })).toString('base64url');
    expect(() => svc.verify(`${evil}.${sig}`, { userId: OTHER, orgId: ORG }, NOW)).toThrow(/bad signature/);
  });

  it('rejects a tampered signature', () => {
    const s = svc.sign({ userId: USER, orgId: ORG }, NOW);
    const flipped = s.slice(0, -2) + (s.endsWith('AA') ? 'BB' : 'AA');
    expect(() => svc.verify(flipped, { userId: USER, orgId: ORG }, NOW)).toThrow(InvalidStateError);
  });

  it('rejects a state signed with another secret', () => {
    const s = forge({ v: 1, u: USER, o: ORG, n: 'n', exp: NOW + 60 }, 'another-secret-another-secret-another-1');
    expect(() => svc.verify(s, { userId: USER, orgId: ORG }, NOW)).toThrow(/bad signature/);
  });

  it('rejects an expired state, and accepts it just before expiry', () => {
    const s = svc.sign({ userId: USER, orgId: ORG }, NOW);
    expect(() => svc.verify(s, { userId: USER, orgId: ORG }, NOW + STATE_TTL_SECONDS - 1)).not.toThrow();
    expect(() => svc.verify(s, { userId: USER, orgId: ORG }, NOW + STATE_TTL_SECONDS)).toThrow(/expired/);
  });

  it('rejects a state minted for another user or another org (not replayable across sessions)', () => {
    const s = svc.sign({ userId: USER, orgId: ORG }, NOW);
    expect(() => svc.verify(s, { userId: OTHER, orgId: ORG }, NOW)).toThrow(/wrong user/);
    expect(() => svc.verify(s, { userId: USER, orgId: OTHER }, NOW)).toThrow(/wrong user/);
  });

  it('rejects validly signed states with missing or wrong claims', () => {
    for (const claims of [
      { u: USER, o: ORG, n: 'n', exp: NOW + 60 }, // no version
      { v: 2, u: USER, o: ORG, n: 'n', exp: NOW + 60 },
      { v: 1, u: USER, o: ORG, n: 'n' }, // no exp
      { v: 1, u: USER, o: ORG, n: 'n', exp: 'soon' },
      { v: 1, u: 5, o: ORG, n: 'n', exp: NOW + 60 },
    ]) {
      expect(() => svc.verify(forge(claims), { userId: USER, orgId: ORG }, NOW)).toThrow(InvalidStateError);
    }
  });

  it.each(['', 'abc', 'a.b.c', '.', 'x'.repeat(2000)])('rejects malformed state %#', (s) => {
    expect(() => svc.verify(s, { userId: USER, orgId: ORG }, NOW)).toThrow(InvalidStateError);
  });

  it('refuses non-UUID ids when signing', () => {
    expect(() => svc.sign({ userId: 'nope', orgId: ORG })).toThrow();
  });

  it('throws a plain Error (not a state error) when the secret is missing or short', () => {
    process.env.GITHUB_STATE_SECRET = 'short';
    expect(() => svc.sign({ userId: USER, orgId: ORG })).toThrow(/GITHUB_STATE_SECRET/);
    let caught: unknown;
    try {
      svc.verify('a.b', { userId: USER, orgId: ORG });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(InvalidStateError);
  });
});
