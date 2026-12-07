// Jest. DNS is injected: no lookup and no connection is ever made.
import { BlockedTargetError, isBlockedIp, parseWebhookUrl, vetWebhookTarget } from './ssrf-guard';

const reason = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof BlockedTargetError) return e.reason;
    throw e;
  }
  return 'ALLOWED';
};

describe('parseWebhookUrl: syntax and hostname rules', () => {
  it.each([
    ['http://hooks.example.com/x', 'https_required'],
    ['ftp://hooks.example.com/x', 'https_required'],
    ['https://user:pw@hooks.example.com/x', 'credentials_in_url'],
    ['https://user@hooks.example.com/x', 'credentials_in_url'],
    ['https://hooks.example.com:8443/x', 'port_not_allowed'],
    ['https://hooks.example.com:80/x', 'port_not_allowed'],
    ['https://localhost/x', 'internal_name'],
    ['https://LOCALHOST/x', 'internal_name'],
    ['https://api.localhost/x', 'internal_name'],
    ['https://printer.local/x', 'internal_name'],
    ['https://db.internal/x', 'internal_name'],
    ['https://metadata.google.internal/x', 'internal_name'],
    ['https://intranet/x', 'internal_name'], // single label
    ['not a url', 'bad_url'],
    ['', 'bad_url'],
    [`https://example.com/${'a'.repeat(2000)}`, 'bad_url'],
  ])('%s -> %s', (url, why) => {
    expect(reason(() => parseWebhookUrl(url))).toBe(why);
  });

  it.each([
    'https://127.0.0.1/x',
    'https://127.1.2.3/x',
    'https://0.0.0.0/x',
    'https://10.0.0.5/x',
    'https://172.16.5.5/x',
    'https://172.31.255.255/x',
    'https://192.168.1.1/x',
    'https://169.254.169.254/latest/meta-data', // cloud metadata
    'https://100.64.0.1/x', // CGNAT
    'https://224.0.0.1/x',
    'https://255.255.255.255/x',
    'https://[::1]/x',
    'https://[::]/x',
    'https://[fe80::1]/x',
    'https://[fd00::1]/x',
    'https://[fc00::1]/x',
    'https://[::ffff:127.0.0.1]/x', // IPv4-mapped loopback
    'https://[::ffff:10.0.0.1]/x',
    'https://[64:ff9b::7f00:1]/x', // NAT64
    'https://[2002:7f00:1::1]/x', // 6to4 wrapping 127.0.0.1
  ])('private literal %s is blocked', (url) => {
    expect(reason(() => parseWebhookUrl(url))).toBe('private_address');
  });

  it('alternative IPv4 spellings are canonicalised by the URL parser and then blocked', () => {
    for (const url of ['https://2130706433/x', 'https://0x7f000001/x', 'https://0x7f.1/x', 'https://017700000001/x', 'https://127.1/x']) {
      expect(reason(() => parseWebhookUrl(url))).toBe('private_address');
    }
  });

  it.each([
    'https://hooks.example.com/path?token=abc',
    'https://hooks.example.com:443/x',
    'https://hooks.example.com./x', // trailing dot
    'https://8.8.8.8/x',
    'https://172.32.0.1/x', // just outside 172.16/12
    'https://100.63.255.255/x', // just below CGNAT
    'https://100.128.0.1/x', // just above CGNAT
    'https://[2606:4700:4700::1111]/x',
  ])('allows %s', (url) => {
    expect(reason(() => parseWebhookUrl(url))).toBe('ALLOWED');
  });
});

describe('isBlockedIp', () => {
  it.each(['2001:db8::1', '2002::1', 'ff02::1', 'fe80::1%eth0', '::ffff:192.168.0.1', 'garbage', '', '999.1.1.1', '1.2.3'])('blocks %p', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });
  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('allows %p', (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });
});

describe('vetWebhookTarget: DNS answers are checked, all of them', () => {
  const v4 = (address: string) => ({ address, family: 4 as const });

  it('returns the vetted addresses for a public name', async () => {
    const r = await vetWebhookTarget('https://hooks.example.com/x', async () => [v4('93.184.216.34')]);
    expect(r.addresses).toEqual([v4('93.184.216.34')]);
    expect(r.url.pathname).toBe('/x');
  });

  it('rejects when ANY answer is private (mixed public + private records)', async () => {
    await expect(vetWebhookTarget('https://evil.example.com/x', async () => [v4('93.184.216.34'), v4('127.0.0.1')])).rejects.toMatchObject({
      reason: 'private_address',
    });
  });

  it('rebinding: a name that now resolves to the metadata address is rejected at delivery time', async () => {
    await expect(vetWebhookTarget('https://rebind.example.com/x', async () => [v4('169.254.169.254')])).rejects.toMatchObject({ reason: 'private_address' });
  });

  it('fails closed on DNS errors and empty answers', async () => {
    await expect(
      vetWebhookTarget('https://nx.example.com/x', async () => {
        throw new Error('ENOTFOUND');
      }),
    ).rejects.toMatchObject({ reason: 'unresolvable' });
    await expect(vetWebhookTarget('https://empty.example.com/x', async () => [])).rejects.toMatchObject({ reason: 'no_addresses' });
  });

  it('does not call DNS for an IP literal, and still blocks private ones', async () => {
    const resolver = jest.fn();
    await expect(vetWebhookTarget('https://10.1.1.1/x', resolver)).rejects.toBeInstanceOf(BlockedTargetError);
    expect((await vetWebhookTarget('https://8.8.8.8/x', resolver)).addresses[0]!.address).toBe('8.8.8.8');
    expect(resolver).not.toHaveBeenCalled();
  });
});
