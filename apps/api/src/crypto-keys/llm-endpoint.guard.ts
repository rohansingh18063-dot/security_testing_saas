import type { EndpointRejectionReason, LlmEndpointNetworkPolicy } from '@audit/shared';
import { classifyIPv4, classifyIp, forbiddenHostnameCategory, looksLikeIpLiteral, parseIPv4, parseIPv6 } from '../live-targets/ip-policy';
import type { DnsPort, ResolvedAddress } from '../live-targets/target-validator';
import { CryptoKeysError } from './crypto-keys.errors';

/**
 * SSRF guard for customer-configured self-hosted LLM endpoints (BYOK tier 'self_hosted').
 *
 * The default rules are the SAME as live scanning (5a): reuse of live-targets/ip-policy.ts, deny by default, public
 * global-unicast addresses only, no internal-looking names, no IP literals, every resolved address checked.
 * The one addition is an EXPLICIT OPERATOR ALLOWLIST (env LLM_SELF_HOSTED_ALLOWLIST), because a real self-hosted model
 * often runs on a private network. An org owner can NEVER widen it from the app: only the platform operator can.
 *
 * Allowlist semantics (deliberately narrow):
 *   - entry "llm.customer.example"   : that exact hostname may resolve to private addresses (and use http if enabled).
 *   - entry "203.0.113.7" / CIDR     : applies ONLY to URLs that are IP literals. A hostname is NEVER allowed into a private
 *                                      range just because the range is listed, otherwise any tenant could name a DNS record
 *                                      that points at the operator's internal server.
 *   - Cloud metadata and link-local addresses are refused EVEN WHEN ALLOWLISTED (an allowlist must not be able to hand a
 *     tenant the instance credentials).
 *
 * The caller must repeat the check before EVERY use (DNS can change after saving: rebinding) and connect to the returned
 * `addresses[0]` with Host/SNI = `host`, following no redirects (same pinned-connect contract as 5a).
 */

export type AllowEntry =
  | { kind: 'host'; host: string }
  | { kind: 'ip'; ip: string }
  | { kind: 'cidr4'; base: number[]; prefix: number };

export interface EndpointPolicy {
  allowlist: AllowEntry[];
  /** http:// is accepted only for allowlisted hosts/IPs and only when this is true. Default false. */
  allowHttpForAllowlisted: boolean;
}

export const ENDPOINT_POLICY = Symbol('ENDPOINT_POLICY');
export const ENDPOINT_DNS_PORT = Symbol('ENDPOINT_DNS_PORT');

export type EndpointCheck =
  | { ok: true; baseUrl: string; host: string; port: number; scheme: 'https' | 'http'; addresses: ResolvedAddress[]; networkPolicy: LlmEndpointNetworkPolicy }
  | { ok: false; reason: EndpointRejectionReason };

const reject = (reason: EndpointRejectionReason): EndpointCheck => ({ ok: false, reason });

/** Parses "LLM_SELF_HOSTED_ALLOWLIST". Invalid entries throw (naming the variable only) so a typo never silently widens or narrows. */
export function parseEndpointAllowlist(raw: string | undefined): AllowEntry[] {
  if (!raw || raw.trim() === '') return [];
  const out: AllowEntry[] = [];
  for (const piece of raw.split(',')) {
    const e = piece.trim().toLowerCase();
    if (e === '') continue;
    const cidr = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(e);
    if (cidr) {
      const base = parseIPv4(cidr[1]!);
      const prefix = Number(cidr[2]);
      if (!base || prefix < 8 || prefix > 32) throw new CryptoKeysError('kek_config_invalid', 'LLM_SELF_HOSTED_ALLOWLIST has an invalid CIDR (IPv4 only, /8 to /32)');
      out.push({ kind: 'cidr4', base, prefix });
    } else if (parseIPv4(e) || parseIPv6(e)) {
      out.push({ kind: 'ip', ip: normalizeIp(e) });
    } else if (/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(e) && !e.includes('..')) {
      out.push({ kind: 'host', host: e });
    } else {
      throw new CryptoKeysError('kek_config_invalid', 'LLM_SELF_HOSTED_ALLOWLIST has an invalid entry');
    }
  }
  return out;
}

export function loadEndpointPolicy(env: NodeJS.ProcessEnv = process.env): EndpointPolicy {
  return {
    allowlist: parseEndpointAllowlist(env.LLM_SELF_HOSTED_ALLOWLIST),
    allowHttpForAllowlisted: env.LLM_SELF_HOSTED_ALLOW_HTTP === 'true', // exact string: anything else is off
  };
}

function normalizeIp(ip: string): string {
  const v4 = parseIPv4(ip);
  if (v4) return v4.join('.');
  const v6 = parseIPv6(ip);
  return v6 ? `v6:${v6.join(':')}` : ip;
}

function ipInCidr4(a: number[], base: number[], prefix: number): boolean {
  const toInt = (x: number[]) => ((x[0]! << 24) | (x[1]! << 16) | (x[2]! << 8) | x[3]!) >>> 0;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (toInt(a) & mask) === (toInt(base) & mask);
}

function literalAllowlisted(ip: string, list: AllowEntry[]): boolean {
  const norm = normalizeIp(ip);
  const v4 = parseIPv4(ip);
  return list.some((e) => (e.kind === 'ip' && e.ip === norm) || (e.kind === 'cidr4' && v4 !== null && ipInCidr4(v4, e.base, e.prefix)));
}

const ALWAYS_DENIED_V4 = new Set(['link_local_metadata', 'cloud_metadata', 'this_network', 'multicast', 'reserved_broadcast']);

/**
 * Addresses refused even for an allowlisted host: instance metadata, link-local, multicast, unspecified. Returns a category
 * or null. Exported for tests. Loopback and RFC1918/ULA are NOT here: those are exactly what an allowlist exists to permit.
 */
export function alwaysDeniedAddress(ip: string): 'metadata_address' | 'private_address' | null {
  const v4 = parseIPv4(ip);
  if (v4) {
    if (ALWAYS_DENIED_V4.has(classifyIPv4(v4).category)) return 'metadata_address';
    if (v4[0] === 100 && v4[1] === 100 && v4[2] === 100 && v4[3] === 200) return 'metadata_address'; // Alibaba metadata
    return null;
  }
  const g = parseIPv6(ip);
  if (!g) return 'private_address'; // does not parse strictly: refuse
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    // IPv4-mapped: judge the embedded IPv4 so ::ffff:169.254.169.254 cannot slip through.
    return alwaysDeniedAddress(`${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`);
  }
  if (g.every((x) => x === 0)) return 'private_address'; // ::
  if ((g[0]! & 0xffc0) === 0xfe80) return 'metadata_address'; // fe80::/10 link-local
  if ((g[0]! & 0xff00) === 0xff00) return 'private_address'; // multicast
  if (g[0] === 0xfd00 && g[1] === 0x0ec2 && g.slice(2, 7).every((x) => x === 0) && g[7] === 0x0254) return 'metadata_address'; // AWS IPv6 metadata
  if (g[0] === 0x64 && g[1] === 0xff9b) return 'private_address'; // NAT64 embeds an IPv4 we do not re-check
  return null;
}

export async function checkEndpointUrl(rawUrl: string, policy: EndpointPolicy, dns: DnsPort): Promise<EndpointCheck> {
  if (typeof rawUrl !== 'string' || rawUrl.length < 8 || rawUrl.length > 300) return reject('invalid_url');
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return reject('invalid_url');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return reject('not_https');
  if (u.username !== '' || u.password !== '') return reject('credentials_in_url');
  if (u.search !== '' || u.hash !== '') return reject('query_or_fragment');

  // WHATWG URL already lowercases, IDNA-encodes and normalises numeric IPv4 forms (0x7f.1 -> 127.0.0.1) for http(s).
  const host = u.hostname.replace(/\.$/, '');
  const isLiteral = looksLikeIpLiteral(host);
  const bareIp = host.startsWith('[') ? host.slice(1, -1) : host;
  const hostAllowed = isLiteral ? literalAllowlisted(bareIp, policy.allowlist) : policy.allowlist.some((e) => e.kind === 'host' && e.host === host);

  if (u.protocol === 'http:' && !(hostAllowed && policy.allowHttpForAllowlisted)) return reject('not_https');
  const scheme = u.protocol === 'https:' ? 'https' : 'http';
  const port = u.port === '' ? (scheme === 'https' ? 443 : 80) : Number(u.port);
  // Non-allowlisted targets: 443 or an unprivileged port. Stops use as a scanner for well-known internal services.
  if (!hostAllowed && !(port === 443 || port >= 1024)) return reject('port_not_allowed');

  const finish = (addresses: ResolvedAddress[]): EndpointCheck => ({
    ok: true,
    baseUrl: `${scheme}://${u.host}${u.pathname.replace(/\/+$/, '')}`, // normalised: no trailing slash
    host,
    port,
    scheme,
    addresses,
    networkPolicy: hostAllowed ? 'operator_allowlisted' : 'public',
  });

  if (isLiteral) {
    if (!hostAllowed) return reject('ip_literal_not_allowed');
    const denied = alwaysDeniedAddress(bareIp);
    if (denied) return reject(denied);
    return finish([{ address: bareIp, family: bareIp.includes(':') ? 6 : 4 }]);
  }

  if (!hostAllowed && forbiddenHostnameCategory(host) !== null) return reject('internal_name');

  let addresses: ResolvedAddress[];
  try {
    addresses = await dns.resolveAddresses(host);
  } catch {
    return reject('dns_error'); // fail closed: an unresolvable answer is never "probably fine"
  }
  if (addresses.length === 0) return reject('does_not_resolve');

  for (const a of addresses) {
    const denied = alwaysDeniedAddress(a.address);
    if (denied) return reject(denied);
    if (!hostAllowed && !classifyIp(a.address).allowed) return reject('private_address');
  }
  return finish(addresses);
}
