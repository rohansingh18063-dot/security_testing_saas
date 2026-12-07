import { assertSafeIdpUrl, isBlockedAddress, UnsafeUrlError } from './url-safety';

// SSRF guard. Pure functions, no DNS, no network. Written, not run.

const reason = (u: string): string | undefined => {
  try {
    assertSafeIdpUrl(u);
  } catch (e) {
    return e instanceof UnsafeUrlError ? e.reason : 'other';
  }
  return undefined;
};

describe('assertSafeIdpUrl', () => {
  it('accepts ordinary https IdP URLs', () => {
    for (const u of ['https://accounts.example.test', 'https://login.example.test/tenant-1/v2.0', 'https://idp.example.test:443/path?x=1']) {
      expect(reason(u)).toBeUndefined();
    }
  });
  it('rejects non-https schemes', () => {
    for (const u of ['http://idp.example.test', 'ftp://idp.example.test', 'file:///etc/passwd', 'javascript:alert(1)', 'gopher://x.example.test']) {
      expect(reason(u)).toBeDefined();
    }
  });
  it('rejects credentials, fragments and non-443 ports', () => {
    expect(reason('https://user:pw@idp.example.test')).toBe('credentials_in_url');
    expect(reason('https://idp.example.test/#x')).toBe('fragment');
    expect(reason('https://idp.example.test:8443')).toBe('port_not_allowed');
  });
  it('rejects IP literals in every spelling the URL parser normalises', () => {
    for (const u of [
      'https://127.0.0.1',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]',
      'https://[::ffff:127.0.0.1]',
      'https://2130706433', // decimal 127.0.0.1
      'https://0x7f000001',
      'https://0177.0.0.1',
      'https://10.0.0.5',
    ]) {
      expect(reason(u)).toBeDefined();
    }
  });
  it('rejects localhost and internal-looking names', () => {
    for (const u of ['https://localhost', 'https://intranet', 'https://db.internal', 'https://svc.cluster.local', 'https://host.local', 'https://x.localhost']) {
      expect(reason(u)).toBe('internal_name');
    }
  });
  it('rejects garbage', () => {
    expect(reason('not a url')).toBe('not_a_url');
    expect(reason('')).toBe('not_a_url');
  });
});

describe('isBlockedAddress (applied to RESOLVED addresses at connect time)', () => {
  it('blocks private, loopback, link-local, CGNAT, multicast and reserved IPv4', () => {
    for (const a of ['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '198.18.0.1', '224.0.0.1', '255.255.255.255']) {
      expect(isBlockedAddress(a)).toBe(true);
    }
  });
  it('allows ordinary public IPv4, including the edges next to private ranges', () => {
    for (const a of ['8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.0', '11.0.0.0', '100.63.255.255', '100.128.0.0']) {
      expect(isBlockedAddress(a)).toBe(false);
    }
  });
  it('blocks IPv6 loopback, unspecified, unique-local, link-local, multicast, documentation, 6to4 and NAT64', () => {
    for (const a of ['::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '2001:db8::1', '2002:7f00:1::1', '64:ff9b::7f00:1']) {
      expect(isBlockedAddress(a)).toBe(true);
    }
  });
  it('judges IPv4-mapped IPv6 by the embedded IPv4 address', () => {
    expect(isBlockedAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedAddress('::ffff:10.0.0.1')).toBe(true);
    expect(isBlockedAddress('::ffff:7f00:1')).toBe(true);
    expect(isBlockedAddress('::ffff:8.8.8.8')).toBe(false);
  });
  it('allows public IPv6', () => {
    expect(isBlockedAddress('2606:4700:4700::1111')).toBe(false);
  });
  it('anything that is not an IP is blocked (fail closed)', () => {
    for (const a of ['', 'localhost', 'example.com', '999.1.1.1', '1.2.3', 'zzzz::1']) {
      expect(isBlockedAddress(a)).toBe(true);
    }
  });
});
