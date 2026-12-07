import { alwaysDeniedAddress, checkEndpointUrl, parseEndpointAllowlist } from './llm-endpoint.guard';
import type { EndpointPolicy } from './llm-endpoint.guard';
import type { DnsPort, ResolvedAddress } from '../live-targets/target-validator';

// Hostnames below are made-up placeholders resolved by a scripted fake DNS: no network is used.
function dns(map: Record<string, string[]>): DnsPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async resolveAddresses(host: string): Promise<ResolvedAddress[]> {
      calls.push(host);
      if (map[host] === undefined) return [];
      return map[host]!.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    },
    async resolveTxt() {
      return [];
    },
  };
}
const open: EndpointPolicy = { allowlist: [], allowHttpForAllowlisted: false };
const reason = async (url: string, policy = open, d = dns({})) => {
  const r = await checkEndpointUrl(url, policy, d);
  return r.ok ? 'ok' : r.reason;
};

describe('checkEndpointUrl: default rules (same as live scanning)', () => {
  const pub = dns({ 'llm.acme-models.com': ['8.8.8.8'] });

  it('accepts an https DNS name that resolves only to public addresses, and returns the addresses to pin', async () => {
    const r = await checkEndpointUrl('https://llm.acme-models.com:8000/v1/', open, pub);
    expect(r).toMatchObject({ ok: true, host: 'llm.acme-models.com', port: 8000, scheme: 'https', networkPolicy: 'public' });
    if (r.ok) {
      expect(r.addresses).toEqual([{ address: '8.8.8.8', family: 4 }]);
      expect(r.baseUrl).toBe('https://llm.acme-models.com:8000/v1');
    }
  });

  it.each([
    ['http://llm.acme-models.com/v1', 'not_https'],
    ['ftp://llm.acme-models.com/', 'not_https'],
    ['https://user:pw@llm.acme-models.com/', 'credentials_in_url'],
    ['https://llm.acme-models.com/v1?key=abc', 'query_or_fragment'],
    ['https://llm.acme-models.com/v1#x', 'query_or_fragment'],
    ['https://llm.acme-models.com:22/', 'port_not_allowed'],
    ['https://llm.acme-models.com:80/', 'port_not_allowed'],
    ['not a url', 'invalid_url'],
    ['', 'invalid_url'],
  ])('refuses %s as %s', async (url, expected) => {
    expect(await reason(url, open, pub)).toBe(expected);
  });

  it.each([
    'https://127.0.0.1/',
    'https://8.8.8.8/', // even a PUBLIC literal: names only unless allowlisted
    'https://[::1]/',
    'https://169.254.169.254/latest/meta-data/',
    'https://0x7f.1/', // numeric forms are normalised by URL parsing, then refused as a literal
    'https://2130706433/', // decimal form of 127.0.0.1
    'https://[::ffff:169.254.169.254]/',
  ])('refuses the IP literal %s', async (url) => {
    expect(await reason(url)).toBe('ip_literal_not_allowed');
  });

  it.each(['localhost', 'metadata.google.internal', 'vllm.internal', 'db.svc', 'intranet', 'printer.local', 'x.cluster.local'])('refuses the internal-looking name %s before any DNS lookup', async (host) => {
    const d = dns({});
    expect(await reason(`https://${host}/`, open, d)).toBe('internal_name');
    expect(d.calls).toEqual([]);
  });

  it('refuses a public-looking name that resolves to a private, loopback or metadata address (all answers are checked)', async () => {
    const d = dns({
      'rebind.acme-models.com': ['8.8.8.8', '10.0.0.5'], // one bad answer among good ones
      'loop.acme-models.com': ['127.0.0.1'],
      'meta.acme-models.com': ['169.254.169.254'],
      'v6.acme-models.com': ['fd00:ec2::254'],
    });
    expect(await reason('https://rebind.acme-models.com/', open, d)).toBe('private_address');
    expect(await reason('https://loop.acme-models.com/', open, d)).toBe('private_address');
    expect(await reason('https://v6.acme-models.com/', open, d)).toBe('metadata_address');
    expect(await reason('https://meta.acme-models.com/', open, d)).toBe('metadata_address');
  });

  it('fails closed when DNS errors or returns nothing', async () => {
    const failing = { calls: [] as string[], resolveAddresses: async (): Promise<ResolvedAddress[]> => { throw new Error('SERVFAIL'); }, resolveTxt: async () => [] as string[] };
    expect(await reason('https://llm.acme-models.com/', open, failing)).toBe('dns_error');
    expect(await reason('https://nothing.acme-models.com/', open, dns({}))).toBe('does_not_resolve');
  });
});

describe('checkEndpointUrl: explicit operator allowlist', () => {
  const policy = (entries: string, allowHttp = false): EndpointPolicy => ({ allowlist: parseEndpointAllowlist(entries), allowHttpForAllowlisted: allowHttp });

  it('lets an allowlisted HOSTNAME resolve to a private address and marks it operator_allowlisted', async () => {
    const d = dns({ 'llm.corp-models.com': ['10.1.2.3'] });
    const r = await checkEndpointUrl('https://llm.corp-models.com:8443/v1', policy('llm.corp-models.com'), d);
    expect(r).toMatchObject({ ok: true, networkPolicy: 'operator_allowlisted' });
  });

  it('an allowlisted internal-looking name (.internal) is accepted, a non-listed one is not', async () => {
    const d = dns({ 'vllm.internal': ['10.1.2.3'], 'other.internal': ['10.1.2.4'] });
    expect(await reason('https://vllm.internal/', policy('vllm.internal'), d)).toBe('ok');
    expect(await reason('https://other.internal/', policy('vllm.internal'), d)).toBe('internal_name');
  });

  it('an IP/CIDR entry applies ONLY to IP-literal URLs, never to a hostname that resolves into that range', async () => {
    const d = dns({ 'attacker.acme-models.com': ['10.9.9.9'] });
    const p = policy('10.0.0.0/8');
    expect(await reason('https://10.9.9.9:8000/', p, d)).toBe('ok');
    expect(await reason('https://11.9.9.9:8000/', p, d)).toBe('ip_literal_not_allowed'); // outside the CIDR
    expect(await reason('https://attacker.acme-models.com/', p, d)).toBe('private_address'); // name not listed
  });

  it('cloud metadata and link-local are refused EVEN WHEN allowlisted', async () => {
    const d = dns({ 'evil.corp-models.com': ['169.254.169.254'], 'v6.corp-models.com': ['fe80::1'], 'ali.corp-models.com': ['100.100.100.200'] });
    const p = policy('evil.corp-models.com,v6.corp-models.com,ali.corp-models.com,169.254.169.254,fd00:ec2::254');
    expect(await reason('https://evil.corp-models.com/', p, d)).toBe('metadata_address');
    expect(await reason('https://v6.corp-models.com/', p, d)).toBe('metadata_address');
    expect(await reason('https://ali.corp-models.com/', p, d)).toBe('metadata_address');
    expect(await reason('https://169.254.169.254/', p, d)).toBe('metadata_address');
    expect(await reason('https://[fd00:ec2::254]/', p, d)).toBe('metadata_address');
  });

  it('IPv4-mapped IPv6 cannot smuggle the metadata address past an allowlisted host', () => {
    expect(alwaysDeniedAddress('::ffff:169.254.169.254')).toBe('metadata_address');
    expect(alwaysDeniedAddress('::')).toBe('private_address');
    expect(alwaysDeniedAddress('10.0.0.1')).toBeNull(); // private is exactly what an allowlist may permit
    expect(alwaysDeniedAddress('127.0.0.1')).toBeNull();
  });

  it('http is accepted only for an allowlisted host AND only when LLM_SELF_HOSTED_ALLOW_HTTP is on', async () => {
    const d = dns({ 'llm.corp-models.com': ['10.1.2.3'], 'llm.acme-models.com': ['8.8.8.8'] });
    expect(await reason('http://llm.corp-models.com:8000/v1', policy('llm.corp-models.com', false), d)).toBe('not_https');
    expect(await reason('http://llm.corp-models.com:8000/v1', policy('llm.corp-models.com', true), d)).toBe('ok');
    expect(await reason('http://llm.acme-models.com:8000/v1', policy('llm.corp-models.com', true), d)).toBe('not_https');
  });

  it('allowlisted hosts may use low ports; others may not', async () => {
    const d = dns({ 'llm.corp-models.com': ['10.1.2.3'] });
    expect(await reason('https://llm.corp-models.com:8/', policy('llm.corp-models.com'), d)).toBe('ok');
  });
});

describe('parseEndpointAllowlist', () => {
  it('parses hosts, IPs and CIDRs; empty means none', () => {
    expect(parseEndpointAllowlist(undefined)).toEqual([]);
    expect(parseEndpointAllowlist(' a.corp-models.com , 10.0.0.0/16 ,192.168.1.5').map((e) => e.kind)).toEqual(['host', 'cidr4', 'ip']);
  });

  it('rejects garbage and too-wide CIDRs instead of silently ignoring them (names the variable only)', () => {
    expect(() => parseEndpointAllowlist('0.0.0.0/0')).toThrow(/LLM_SELF_HOSTED_ALLOWLIST/);
    expect(() => parseEndpointAllowlist('10.0.0.0/7')).toThrow(/LLM_SELF_HOSTED_ALLOWLIST/);
    expect(() => parseEndpointAllowlist('bad host!')).toThrow(/LLM_SELF_HOSTED_ALLOWLIST/);
    expect(() => parseEndpointAllowlist('*.corp-models.com')).toThrow(/LLM_SELF_HOSTED_ALLOWLIST/);
  });
});
