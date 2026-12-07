import { FakeDns, PUBLIC_IP } from './test-support';
import { LiveRefusal, normalizeTargetUrl, resolveAndPin } from './target-validator';

describe('normalizeTargetUrl', () => {
  it('normalises case, trailing dot, default port and drops the path', () => {
    expect(normalizeTargetUrl('HTTPS://Shop.Example-Customer.com./a/b?c=d')).toEqual({
      scheme: 'https',
      host: 'shop.example-customer.com',
      port: 443,
    });
    expect(normalizeTargetUrl('shop.example-customer.com')).toMatchObject({ scheme: 'https', port: 443 });
    expect(normalizeTargetUrl('http://shop.example-customer.com:8080')).toMatchObject({ scheme: 'http', port: 8080 });
  });

  it('punycodes IDN hosts so the stored name is what DNS and TLS see', () => {
    expect(normalizeTargetUrl('https://bücher.example-customer.com').host).toBe('xn--bcher-kva.example-customer.com');
  });

  const refused = [
    'http://localhost',
    'http://127.0.0.1',
    'http://[::1]/',
    'http://2130706433/', // decimal 127.0.0.1
    'http://0x7f.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/',
    'https://user:pass@shop.example-customer.com/', // userinfo trick
    'ftp://shop.example-customer.com/',
    'https://shop.example-customer.com:22/', // port not on the allow-list
    'https://printer.local',
    'https://intranet',
  ];
  it.each(refused)('refuses %s', (u) => {
    expect(() => normalizeTargetUrl(u)).toThrow(LiveRefusal);
  });
});

describe('resolveAndPin (rebinding defence, step 1)', () => {
  it('pins one public IP and keeps all answers as evidence', async () => {
    const dns = new FakeDns([[{ address: PUBLIC_IP, family: 4 }, { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 }]]);
    const p = await resolveAndPin('shop.example-customer.com', dns);
    expect(p.pinnedIp).toBe(PUBLIC_IP);
    expect(p.all).toHaveLength(2);
  });

  it('refuses a name that resolves to the cloud metadata address', async () => {
    const dns = new FakeDns([[{ address: '169.254.169.254', family: 4 }]]);
    await expect(resolveAndPin('evil.example-customer.com', dns)).rejects.toMatchObject({
      reason: 'target_address_forbidden',
      category: 'link_local_metadata',
    });
  });

  it('refuses when ONE of several answers is private (mixed-record rebinding trick)', async () => {
    const dns = new FakeDns([[{ address: PUBLIC_IP, family: 4 }, { address: '10.0.0.7', family: 4 }]]);
    await expect(resolveAndPin('mixed.example-customer.com', dns)).rejects.toMatchObject({ reason: 'target_address_forbidden' });
  });

  it('refuses private IPv6 and IPv4-mapped answers', async () => {
    for (const address of ['fd00::1', '::ffff:10.0.0.1', '::1']) {
      const dns = new FakeDns([[{ address, family: 6 }]]);
      await expect(resolveAndPin('v6.example-customer.com', dns)).rejects.toBeInstanceOf(LiveRefusal);
    }
  });

  it('refuses an unresolvable name and an internal name without asking DNS at all', async () => {
    const empty = new FakeDns([[]]);
    await expect(resolveAndPin('nx.example-customer.com', empty)).rejects.toMatchObject({ reason: 'dns_unresolvable' });
    const dns = new FakeDns();
    await expect(resolveAndPin('db.internal', dns)).rejects.toMatchObject({ reason: 'target_name_forbidden' });
    expect(dns.calls).toBe(0);
  });
});
