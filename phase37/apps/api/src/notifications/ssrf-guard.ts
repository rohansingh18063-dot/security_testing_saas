import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * SSRF rules for customer-supplied webhook targets. Applied TWICE: when a destination is saved (fast feedback) and
 * again at EVERY delivery (DNS can change between the two: rebinding). Delivery then connects to the exact IP that
 * was validated (see webhook-http.client.ts), so there is no second, unchecked lookup.
 *
 * Rules (all must hold):
 *  - https only, default port 443 only, no user:password in the URL, length <= 2000;
 *  - hostname is not localhost / *.localhost / *.local / *.internal / *.localdomain / single-label, and not a known
 *    cloud metadata name;
 *  - every address the name resolves to is a public unicast address. If ANY address is blocked the target is
 *    rejected (an attacker mixing one public and one private record gets nothing);
 *  - IP-literal hosts are checked directly. The WHATWG URL parser already canonicalises decimal/octal/hex IPv4
 *    spellings (http://2130706433 -> 127.0.0.1), so only canonical forms reach the range checks.
 * Redirects are never followed by the client, so a public host cannot bounce us to an internal one.
 */

export class BlockedTargetError extends Error {
  constructor(readonly reason: string) {
    super(`blocked target: ${reason}`);
    this.name = 'BlockedTargetError';
  }
}

const BLOCKED_NAMES = new Set(['localhost', 'metadata', 'metadata.google.internal', 'instance-data']);
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.lan', '.home', '.corp', '.intranet'];

/** Validates syntax and the hostname only (no DNS). Returns the parsed URL. */
export function parseWebhookUrl(raw: string): URL {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2000) throw new BlockedTargetError('bad_url');
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BlockedTargetError('bad_url');
  }
  if (u.protocol !== 'https:') throw new BlockedTargetError('https_required');
  if (u.username || u.password) throw new BlockedTargetError('credentials_in_url');
  if (u.port !== '' && u.port !== '443') throw new BlockedTargetError('port_not_allowed');
  const host = stripBrackets(u.hostname).toLowerCase().replace(/\.$/, '');
  if (!host) throw new BlockedTargetError('bad_url');
  if (isIP(host)) {
    if (isBlockedIp(host)) throw new BlockedTargetError('private_address');
    return u;
  }
  if (BLOCKED_NAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) throw new BlockedTargetError('internal_name');
  if (!host.includes('.')) throw new BlockedTargetError('internal_name');
  return u;
}

const stripBrackets = (h: string): string => (h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h);

// ----------------------------------------------------------------------------------- IP classification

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

// [network, prefix length]. Anything inside is NOT publicly routable unicast.
const V4_BLOCKS: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, includes the cloud metadata address 169.254.169.254
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
];

function v4Blocked(ip: string): boolean {
  const n = v4ToInt(ip);
  if (n === null) return true; // unparsable: fail closed
  return V4_BLOCKS.some(([net, bits]) => {
    const base = v4ToInt(net)!;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((base & mask) >>> 0);
  });
}

/** Expands any valid IPv6 text form (including ::, and a dotted IPv4 tail) to 8 hextets, or null. */
function expandV6(ip: string): number[] | null {
  let s = ip.split('%')[0]!; // drop zone id
  if (s.includes('.')) {
    const i = s.lastIndexOf(':');
    const n = v4ToInt(s.slice(i + 1));
    if (n === null) return null;
    s = `${s.slice(0, i + 1)}${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string): number[] | null => {
    if (part === '') return [];
    const out: number[] = [];
    for (const g of part.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = parse(halves[0]!);
  const tail = halves.length === 2 ? parse(halves[1]!) : [];
  if (!head || !tail) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  if (fill < 1) return null;
  return [...head, ...Array<number>(fill).fill(0), ...tail];
}

function v6Blocked(ip: string): boolean {
  const g = expandV6(ip);
  if (!g) return true; // unparsable: fail closed
  const allZeroTo = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (allZeroTo(8)) return true; // ::
  if (allZeroTo(7) && g[7] === 1) return true; // ::1
  // IPv4-mapped ::ffff:a.b.c.d and IPv4-compatible ::a.b.c.d: judge by the embedded v4 address.
  if (allZeroTo(5) && (g[5] === 0xffff || g[5] === 0)) return v4Blocked(`${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`);
  const first = g[0]!;
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (first === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) return true; // documentation, Teredo
  if (first === 0x2002) return true; // 6to4: embeds an IPv4 we would also have to vet; refuse the whole range
  if (first === 0x0064 && g[1] === 0xff9b) return true; // NAT64 64:ff9b::/96
  // Everything that is not global unicast 2000::/3 is refused too.
  if ((first & 0xe000) !== 0x2000) return true;
  return false;
}

/** true when the address must never be contacted. Unknown or malformed input is blocked (fail closed). */
export function isBlockedIp(ip: string): boolean {
  const clean = stripBrackets(ip);
  const fam = isIP(clean.split('%')[0]!);
  if (fam === 4) return v4Blocked(clean);
  if (fam === 6) return v6Blocked(clean);
  return true;
}

// ----------------------------------------------------------------------------------- DNS

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}
/** Injectable so tests never hit DNS. */
export type DnsResolver = (hostname: string) => Promise<ResolvedAddress[]>;
export const DNS_RESOLVER = Symbol('DNS_RESOLVER');

export const systemResolver: DnsResolver = async (hostname) => {
  const all = await lookup(hostname, { all: true, verbatim: true });
  return all.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));
};

/**
 * Parse + resolve + vet. Returns the URL and the vetted addresses (use ONLY these to connect).
 * Throws BlockedTargetError for any violation, including 'unresolvable' and 'no_addresses'.
 */
export async function vetWebhookTarget(raw: string, resolve: DnsResolver = systemResolver): Promise<{ url: URL; addresses: ResolvedAddress[] }> {
  const url = parseWebhookUrl(raw);
  const host = stripBrackets(url.hostname).toLowerCase().replace(/\.$/, '');
  if (isIP(host)) return { url, addresses: [{ address: host, family: isIP(host) === 6 ? 6 : 4 }] };
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolve(host);
  } catch {
    throw new BlockedTargetError('unresolvable');
  }
  if (addresses.length === 0) throw new BlockedTargetError('no_addresses');
  for (const a of addresses) {
    if (isBlockedIp(a.address)) throw new BlockedTargetError('private_address');
  }
  return { url, addresses };
}
