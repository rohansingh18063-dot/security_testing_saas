/**
 * Pure address and hostname policy for live scanning (SSRF defence). No I/O, no dependencies, so it is trivially
 * testable and reusable by the 5b worker through the API-issued pinned IP.
 *
 * Principle: DENY BY DEFAULT. An address is allowed only if it parses strictly AND lies in public global-unicast
 * space. Anything odd (leading zeros, zone ids, hex/octal forms, IPv4-mapped IPv6, NAT64, 6to4, Teredo) is refused
 * rather than interpreted, because every interpretation difference between this parser and the OS socket layer is
 * a bypass.
 */

export interface IpVerdict {
  allowed: boolean;
  /** Fixed category for logs/tests; never user text. */
  category: string;
}

const deny = (category: string): IpVerdict => ({ allowed: false, category });
const allow: IpVerdict = { allowed: true, category: 'public' };

/** Strict dotted-quad: exactly four decimal octets 0-255, NO leading zeros (ambiguous octal), nothing else. */
export function parseIPv4(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const out: number[] = [];
  for (let i = 1; i <= 4; i++) {
    const part = m[i]!;
    if (part.length > 1 && part.startsWith('0')) return null;
    const n = Number(part);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

/** IPv6 text to eight 16-bit groups, or null. Supports '::' and an embedded IPv4 tail. Rejects zone ids ('%'). */
export function parseIPv6(input: string): number[] | null {
  let s = input;
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (s.includes('%') || !/^[0-9a-fA-F:.]+$/.test(s)) return null;

  // Embedded IPv4 in the last 32 bits (e.g. ::ffff:1.2.3.4) becomes two hex groups.
  const lastColon = s.lastIndexOf(':');
  if (lastColon === -1) return null;
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (!v4) return null;
    const hi = ((v4[0]! << 8) | v4[1]!).toString(16);
    const lo = ((v4[2]! << 8) | v4[3]!).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const dbl = s.split('::');
  if (dbl.length > 2) return null;
  const toGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const gs = part.split(':');
    const out: number[] = [];
    for (const g of gs) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = toGroups(dbl[0]!);
  if (!head) return null;
  if (dbl.length === 1) return head.length === 8 ? head : null;
  const rest = toGroups(dbl[1]!);
  if (!rest) return null;
  const missing = 8 - head.length - rest.length;
  if (missing < 1) return null; // '::' must stand for at least one group
  return [...head, ...new Array<number>(missing).fill(0), ...rest];
}

const inV4 = (a: number[], base: [number, number, number, number], prefix: number): boolean => {
  const toInt = (x: number[]) => ((x[0]! << 24) | (x[1]! << 16) | (x[2]! << 8) | x[3]!) >>> 0;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (toInt(a) & mask) === (toInt(base) & mask);
};

/** Forbidden IPv4 ranges (IANA special-purpose registry plus well-known provider metadata addresses). */
const V4_FORBIDDEN: { base: [number, number, number, number]; prefix: number; category: string }[] = [
  { base: [0, 0, 0, 0], prefix: 8, category: 'this_network' },
  { base: [10, 0, 0, 0], prefix: 8, category: 'private' },
  { base: [100, 64, 0, 0], prefix: 10, category: 'cgnat_shared' }, // also covers Alibaba metadata 100.100.100.200
  { base: [127, 0, 0, 0], prefix: 8, category: 'loopback' },
  { base: [169, 254, 0, 0], prefix: 16, category: 'link_local_metadata' }, // 169.254.169.254 AWS/GCP/Azure/Oracle
  { base: [172, 16, 0, 0], prefix: 12, category: 'private' },
  { base: [192, 0, 0, 0], prefix: 24, category: 'ietf_protocol' },
  { base: [192, 0, 2, 0], prefix: 24, category: 'documentation' },
  { base: [192, 88, 99, 0], prefix: 24, category: 'relay_6to4' },
  { base: [192, 168, 0, 0], prefix: 16, category: 'private' },
  { base: [198, 18, 0, 0], prefix: 15, category: 'benchmarking' },
  { base: [198, 51, 100, 0], prefix: 24, category: 'documentation' },
  { base: [203, 0, 113, 0], prefix: 24, category: 'documentation' },
  { base: [224, 0, 0, 0], prefix: 4, category: 'multicast' },
  { base: [240, 0, 0, 0], prefix: 4, category: 'reserved_broadcast' },
  // Azure's wire server / DHCP-DNS virtual IP is a PUBLIC-looking address that exposes host metadata.
  { base: [168, 63, 129, 16], prefix: 32, category: 'cloud_metadata' },
];

export function classifyIPv4(a: number[]): IpVerdict {
  for (const r of V4_FORBIDDEN) if (inV4(a, r.base, r.prefix)) return deny(r.category);
  return allow;
}

export function classifyIPv6(g: number[]): IpVerdict {
  // Allow ONLY global unicast 2000::/3, then carve out the special-purpose blocks inside it.
  // That already refuses ::, ::1, ::ffff:0:0/96 (IPv4-mapped), 64:ff9b::/96 (NAT64), fc00::/7 (ULA, incl. AWS
  // IPv6 metadata fd00:ec2::254), fe80::/10, fec0::/10 and ff00::/8 without having to enumerate them.
  if ((g[0]! & 0xe000) !== 0x2000) return deny('non_global_unicast');
  if (g[0] === 0x2001 && g[1]! < 0x0200) return deny('ietf_protocol_teredo'); // 2001::/23 (includes Teredo 2001::/32)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return deny('documentation');
  if (g[0] === 0x2002) return deny('relay_6to4'); // embeds an IPv4 address we would have to re-check: refuse
  if (g[0] === 0x3fff && g[1]! < 0x1000) return deny('documentation'); // 3fff::/20
  return allow;
}

/** Classifies a literal IP (v4 or v6). Anything that does not parse strictly is refused. */
export function classifyIp(ip: string): IpVerdict {
  const v4 = parseIPv4(ip);
  if (v4) return classifyIPv4(v4);
  const v6 = parseIPv6(ip);
  if (v6) return classifyIPv6(v6);
  return deny('unparseable');
}

/** True if the string looks like an IP literal in ANY common notation (so it can never pass as a hostname). */
export function looksLikeIpLiteral(host: string): boolean {
  const h = host.startsWith('[') ? host.slice(1, -1) : host;
  if (h.includes(':')) return true; // IPv6 (a hostname cannot contain ':')
  if (/^[0-9.]+$/.test(h)) return true; // dotted/decimal forms
  if (/^0x[0-9a-f]+$/i.test(h) || /^0x[0-9a-f.x]+$/i.test(h)) return true; // hex forms
  // A name whose LAST label is all digits is read as an IPv4 by inet_aton-style parsers.
  const last = h.split('.').pop() ?? '';
  return /^\d+$/.test(last) || /^0x[0-9a-f]+$/i.test(last);
}

const FORBIDDEN_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal', // AWS/GCP internal DNS, metadata.google.internal
  '.intranet',
  '.corp',
  '.lan',
  '.home',
  '.home.arpa',
  '.private',
  '.cluster.local',
  '.svc',
  '.in-addr.arpa',
  '.ip6.arpa',
  '.onion',
  '.test',
  '.invalid',
  '.example',
];
const FORBIDDEN_EXACT = new Set(['localhost', 'metadata', 'metadata.google.internal', 'instance-data', 'kubernetes']);

/**
 * Hostname-level check, BEFORE any DNS lookup. Expects a lowercased ASCII host without trailing dot.
 * Returns a fixed category if the name is internal-looking or an IP literal, else null.
 * (This is a cheap first filter; the authoritative check is on the resolved addresses.)
 */
export function forbiddenHostnameCategory(host: string): string | null {
  if (host.length === 0 || host.length > 253) return 'invalid';
  if (looksLikeIpLiteral(host)) return 'ip_literal';
  if (FORBIDDEN_EXACT.has(host)) return 'internal_name';
  for (const suf of FORBIDDEN_SUFFIXES) if (host.endsWith(suf)) return 'internal_name';
  if (!host.includes('.')) return 'single_label'; // intranet short names
  return null;
}
