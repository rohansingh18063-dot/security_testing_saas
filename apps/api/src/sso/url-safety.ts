import { isIP } from 'node:net';

/**
 * SSRF guard for every URL the server fetches on behalf of an organisation's IdP configuration
 * (discovery document, token endpoint, JWKS). The issuer is attacker-influenced input (any org owner can type
 * any URL), so the server must never be steerable at its own network.
 *
 * Two layers: assertSafeIdpUrl() rejects bad URLs at save time (shape + literal IPs + obvious internal names);
 * isBlockedAddress() is applied to the RESOLVED addresses at connect time by NodeHttpClient, which defeats
 * DNS names that point at private ranges (and rebinding between check and use, because the connection is
 * made to the very address that was checked).
 */

export class UnsafeUrlError extends Error {
  constructor(public readonly reason: string) {
    super(`unsafe_url:${reason}`);
  }
}

const BLOCKED_SUFFIXES = ['.local', '.localhost', '.internal', '.intranet', '.lan', '.home', '.corp', '.cluster.local'];

/** Dotted-quad IPv4 string to 32-bit number, or null. */
function v4ToInt(ip: string): number | null {
  const p = ip.split('.');
  if (p.length !== 4) return null;
  let n = 0;
  for (const part of p) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const v = Number(part);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

const V4_BLOCKS: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, includes cloud metadata 169.254.169.254
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
];

function v4Blocked(ip: string): boolean {
  const n = v4ToInt(ip);
  if (n === null) return true; // unparsable: fail closed
  return V4_BLOCKS.some(([base, bits]) => {
    const b = v4ToInt(base)!;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((b & mask) >>> 0);
  });
}

/** Expands an IPv6 literal to 8 hextets, or null. Handles '::' and an embedded IPv4 tail. */
function expandV6(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  let tail: number[] = [];
  const lastColon = s.lastIndexOf(':');
  const maybeV4 = s.slice(lastColon + 1);
  if (maybeV4.includes('.')) {
    const n = v4ToInt(maybeV4);
    if (n === null) return null;
    tail = [(n >>> 16) & 0xffff, n & 0xffff];
    s = s.slice(0, lastColon + 1) + '0:0';
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === '' ? [] : part.split(':'));
  const head = parse(halves[0]!);
  const rest = halves.length === 2 ? parse(halves[1]!) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (all.length !== 8) return null;
  const nums = all.map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN));
  if (nums.some(Number.isNaN)) return null;
  if (tail.length) {
    nums[6] = tail[0]!;
    nums[7] = tail[1]!;
  }
  return nums;
}

function v6Blocked(ip: string): boolean {
  const h = expandV6(ip);
  if (!h) return true; // unparsable: fail closed
  const allZeroTo = (n: number) => h.slice(0, n).every((x) => x === 0);
  if (allZeroTo(7) && (h[7] === 0 || h[7] === 1)) return true; // :: and ::1
  // IPv4-mapped (::ffff:a.b.c.d) and deprecated IPv4-compatible (::a.b.c.d): judge the embedded v4.
  if (allZeroTo(5) && (h[5] === 0xffff || h[5] === 0)) return v4Blocked(`${h[6]! >>> 8}.${h[6]! & 255}.${h[7]! >>> 8}.${h[7]! & 255}`);
  if ((h[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((h[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0]! & 0xff00) === 0xff00) return true; // multicast
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // documentation
  if (h[0] === 0x64 && h[1] === 0xff9b) return true; // NAT64 well-known prefix: may reach internal v4
  if (h[0] === 0x2002) return true; // 6to4: embeds an arbitrary v4
  return false;
}

/** True when the address must never be connected to. Anything unparsable counts as blocked. */
export function isBlockedAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return v4Blocked(address);
  if (kind === 6) return v6Blocked(address);
  return true;
}

export type SafeUrlOptions = {
  /** Local development against a mock IdP only. Never set from user input. */
  allowInsecureDev?: boolean;
};

/**
 * Accepts only: https, no credentials, no fragment, port 443 only (unless dev mode), and a host that is a DNS
 * name which does not look internal and is not an IP literal (IdPs use names; an IP literal issuer is almost
 * certainly an attempt to reach something internal).
 * Returns the parsed URL.
 */
export function assertSafeIdpUrl(raw: string, opts: SafeUrlOptions = {}): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UnsafeUrlError('not_a_url');
  }
  if (u.protocol !== 'https:' && !(opts.allowInsecureDev && u.protocol === 'http:')) throw new UnsafeUrlError('not_https');
  if (u.username || u.password) throw new UnsafeUrlError('credentials_in_url');
  if (u.hash) throw new UnsafeUrlError('fragment');
  if (!opts.allowInsecureDev && u.port !== '' && u.port !== '443') throw new UnsafeUrlError('port_not_allowed');

  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (host === '' ) throw new UnsafeUrlError('no_host');
  if (isIP(host) !== 0) {
    if (!opts.allowInsecureDev) throw new UnsafeUrlError('ip_literal');
    return u;
  }
  if (!opts.allowInsecureDev) {
    if (host === 'localhost' || !host.includes('.')) throw new UnsafeUrlError('internal_name');
    if (BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) throw new UnsafeUrlError('internal_name');
    // Numeric-looking hosts like 2130706433 or 0x7f.1 are parsed by WHATWG URL into IPs already
    // (so isIP above caught them); a remaining all-numeric label set is still refused.
    if (/^[0-9.]+$/.test(host)) throw new UnsafeUrlError('ip_literal');
  }
  return u;
}
