import { classifyIp, forbiddenHostnameCategory, looksLikeIpLiteral, parseIPv4, parseIPv6 } from './ip-policy';

describe('classifyIp: forbidden addresses', () => {
  const forbidden: [string, string][] = [
    ['127.0.0.1', 'loopback'],
    ['127.255.255.254', 'loopback'],
    ['10.0.0.5', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.1.1', 'private'],
    ['169.254.169.254', 'link_local_metadata'], // AWS/GCP/Azure/Oracle metadata
    ['100.100.100.200', 'cgnat_shared'], // Alibaba metadata
    ['168.63.129.16', 'cloud_metadata'], // Azure wire server
    ['0.0.0.0', 'this_network'],
    ['224.0.0.1', 'multicast'],
    ['255.255.255.255', 'reserved_broadcast'],
    ['::1', 'non_global_unicast'],
    ['::', 'non_global_unicast'],
    ['fe80::1', 'non_global_unicast'],
    ['fd00:ec2::254', 'non_global_unicast'], // AWS IPv6 metadata
    ['fc00::1', 'non_global_unicast'],
    ['::ffff:127.0.0.1', 'non_global_unicast'], // IPv4-mapped loopback
    ['::ffff:169.254.169.254', 'non_global_unicast'],
    ['64:ff9b::7f00:1', 'non_global_unicast'], // NAT64 wrapping 127.0.0.1
    ['2002:7f00:1::1', 'relay_6to4'],
    ['2001:0:4136:e378:8000:63bf:3fff:fdd2', 'ietf_protocol_teredo'],
    ['2001:db8::1', 'documentation'],
  ];
  it.each(forbidden)('refuses %s (%s)', (ip, category) => {
    const v = classifyIp(ip);
    expect(v.allowed).toBe(false);
    expect(v.category).toBe(category);
  });

  it('refuses ambiguous or malformed notations instead of interpreting them', () => {
    for (const s of ['0177.0.0.1', '127.1', '2130706433', '0x7f.0.0.1', '1.2.3', '1.2.3.4.5', '256.1.1.1', 'fe80::1%eth0', '', 'localhost', '1.2.3.04']) {
      expect(classifyIp(s).allowed).toBe(false);
    }
  });

  it('allows ordinary public addresses', () => {
    expect(classifyIp('93.184.216.34').allowed).toBe(true);
    expect(classifyIp('8.8.8.8').allowed).toBe(true);
    expect(classifyIp('172.32.0.1').allowed).toBe(true); // just outside 172.16/12
    expect(classifyIp('2606:2800:220:1:248:1893:25c8:1946').allowed).toBe(true);
  });
});

describe('parsers', () => {
  it('parseIPv4 is strict', () => {
    expect(parseIPv4('1.2.3.4')).toEqual([1, 2, 3, 4]);
    expect(parseIPv4('01.2.3.4')).toBeNull();
  });
  it('parseIPv6 expands :: and embedded IPv4', () => {
    expect(parseIPv6('::1')).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(parseIPv6('::ffff:1.2.3.4')).toEqual([0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304]);
    expect(parseIPv6('1::2::3')).toBeNull();
    expect(parseIPv6('1:2:3:4:5:6:7:8:9')).toBeNull();
  });
});

describe('hostnames', () => {
  it('flags IP literals in any notation', () => {
    for (const h of ['127.0.0.1', '[::1]', '2130706433', '0x7f.0.0.1', '10.1', 'example.123']) {
      expect(looksLikeIpLiteral(h)).toBe(true);
    }
    expect(looksLikeIpLiteral('example.com')).toBe(false);
  });

  it('refuses internal-looking names before any DNS lookup', () => {
    for (const h of [
      'localhost',
      'app.localhost',
      'printer.local',
      'metadata.google.internal',
      'db.internal',
      'svc.cluster.local',
      'intranet',
      'x.onion',
      '127.0.0.1',
    ]) {
      expect(forbiddenHostnameCategory(h)).not.toBeNull();
    }
    expect(forbiddenHostnameCategory('shop.example-customer.com')).toBeNull();
  });
});
