import { LIVE_MAX_REDIRECTS } from '@audit/shared';
import { assertPeerIsPinned, createPinnedLookup, evaluateRedirect } from './pinned-connect';
import type { OriginRef } from './pinned-connect';
import { LiveRefusal } from './target-validator';

const origin: OriginRef = { scheme: 'https', host: 'shop.example-customer.com', port: 443 };

describe('createPinnedLookup (rebinding defence, step 2)', () => {
  it('answers only with the pinned IP, whatever name is asked for', (done) => {
    const lookup = createPinnedLookup('93.184.216.34');
    lookup('attacker-rebinds.example', {}, (err, address, family) => {
      expect(err).toBeNull();
      expect(address).toBe('93.184.216.34');
      expect(family).toBe(4);
      done();
    });
  });

  it('supports the { all: true } calling convention', (done) => {
    const lookup = createPinnedLookup('93.184.216.34');
    (lookup as unknown as (h: string, o: object, cb: (e: unknown, a: unknown) => void) => void)('x', { all: true }, (err, a) => {
      expect(err).toBeNull();
      expect(a).toEqual([{ address: '93.184.216.34', family: 4 }]);
      done();
    });
  });

  it('errors instead of connecting if the pinned value itself is not allowed (tampering / caller bug)', (done) => {
    const lookup = createPinnedLookup('169.254.169.254');
    lookup('x', {}, (err) => {
      expect(err).toBeTruthy();
      done();
    });
  });
});

describe('assertPeerIsPinned', () => {
  it('accepts the pinned peer, including the IPv4-mapped spelling', () => {
    expect(() => assertPeerIsPinned('93.184.216.34', '93.184.216.34')).not.toThrow();
    expect(() => assertPeerIsPinned('::ffff:93.184.216.34', '93.184.216.34')).not.toThrow();
  });
  it('aborts when the socket reached a different address or none', () => {
    expect(() => assertPeerIsPinned('10.0.0.1', '93.184.216.34')).toThrow(LiveRefusal);
    expect(() => assertPeerIsPinned(undefined, '93.184.216.34')).toThrow(LiveRefusal);
  });
});

describe('evaluateRedirect', () => {
  it('follows same-origin relative and absolute redirects', () => {
    expect(evaluateRedirect(origin, '/next?a=1', 0)).toEqual({ follow: true, path: '/next?a=1' });
    expect(evaluateRedirect(origin, 'https://shop.example-customer.com/x', 1)).toEqual({ follow: true, path: '/x' });
  });

  it('refuses cross-host, cross-port, scheme change, userinfo and metadata destinations', () => {
    for (const loc of [
      'https://other.example.com/',
      'https://shop.example-customer.com:8443/',
      'http://shop.example-customer.com/',
      'http://169.254.169.254/latest/meta-data/',
      'https://user@shop.example-customer.com/',
    ]) {
      expect(evaluateRedirect(origin, loc, 0).follow).toBe(false);
    }
  });

  it('stops after LIVE_MAX_REDIRECTS hops and on a missing/oversized Location', () => {
    expect(evaluateRedirect(origin, '/a', LIVE_MAX_REDIRECTS)).toEqual({ follow: false, category: 'too_many_hops' });
    expect(evaluateRedirect(origin, undefined, 0)).toMatchObject({ follow: false });
    expect(evaluateRedirect(origin, `/${'a'.repeat(3000)}`, 0)).toMatchObject({ follow: false });
  });
});
