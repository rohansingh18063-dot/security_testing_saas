import { toASCII } from 'node:url';
import type { LiveRefusalReason } from '@audit/shared';
import { classifyIp, forbiddenHostnameCategory } from './ip-policy';

/** A refusal with a fixed reason code. The message never contains user input. */
export class LiveRefusal extends Error {
  constructor(
    readonly reason: LiveRefusalReason,
    /** Fixed category from ip-policy (e.g. 'link_local_metadata'); safe to log. */
    readonly category?: string,
  ) {
    super(`Live action refused: ${reason}`);
    this.name = 'LiveRefusal';
  }
}

export interface NormalizedTarget {
  scheme: 'https' | 'http';
  /** Lowercase ASCII (punycode), no trailing dot, no port. */
  host: string;
  port: number;
}

/**
 * Ports a target may use. Deliberately short: scanning arbitrary ports turns the product into a port prober.
 * TODO(owner): confirm the list; adding a port is a code change so it gets reviewed.
 */
export const ALLOWED_TARGET_PORTS: readonly number[] = [80, 443, 8080, 8443];

/**
 * Parses what the user typed into scheme + host + port, or throws LiveRefusal. Rules:
 *  - only http/https, no userinfo (user:pass@host is a classic URL-confusion trick), no fragments needed;
 *  - IP literals in ANY notation are refused (ownership by DNS/file needs a name, and 0x7f.1 / 2130706433 style
 *    forms are bypass attempts);
 *  - internal-looking names are refused before DNS is ever asked;
 *  - the IDN host is converted to punycode so the stored host is exactly what DNS and TLS will see.
 * Path and query are dropped: a target is an ORIGIN, never a path.
 */
export function normalizeTargetUrl(input: string): NormalizedTarget {
  let raw = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`; // bare "example.com" means https
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LiveRefusal('target_name_forbidden', 'unparseable_url');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new LiveRefusal('target_name_forbidden', 'scheme');
  if (url.username !== '' || url.password !== '') throw new LiveRefusal('target_name_forbidden', 'userinfo');

  // WHATWG URL already lowercases and punycodes; toASCII is a second, explicit pass. Strip one trailing dot.
  let host = toASCII(url.hostname).toLowerCase();
  if (host.endsWith('.')) host = host.slice(0, -1);
  // url.hostname keeps IPv6 brackets; both forms are caught by forbiddenHostnameCategory.
  const cat = forbiddenHostnameCategory(host);
  if (cat) throw new LiveRefusal('target_name_forbidden', cat);

  const scheme = url.protocol === 'https:' ? 'https' : 'http';
  const port = url.port === '' ? (scheme === 'https' ? 443 : 80) : Number(url.port);
  if (!ALLOWED_TARGET_PORTS.includes(port)) throw new LiveRefusal('target_name_forbidden', 'port_not_allowed');
  return { scheme, host, port };
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

/** Injectable DNS (real implementation: dns-port.ts). Tests pass a scripted fake, so no network is needed. */
export interface DnsPort {
  /** All A and AAAA answers for host (never follows a CNAME to a forbidden name silently: answers are IPs). */
  resolveAddresses(host: string): Promise<ResolvedAddress[]>;
  /** TXT records, each record's chunks already concatenated. */
  resolveTxt(name: string): Promise<string[]>;
}

export interface PinnedAddress {
  /** The single IP every connection for this run must use. */
  pinnedIp: string;
  family: 4 | 6;
  /** Everything the name resolved to (kept as evidence). */
  all: string[];
}

/**
 * DNS-rebinding defence, step 1 (resolve, validate, PIN):
 *  - resolve once; if the name has NO answer -> dns_unresolvable;
 *  - EVERY answer must be public. One private/metadata record among public ones refuses the target: an attacker
 *    who controls the zone can publish a mixed set and rely on the client picking the bad one later;
 *  - return one IP to pin. The caller stores it on the lease; the worker connects to THAT IP with the original
 *    Host header / TLS SNI and never resolves the name again (step 2: pinned-lookup.ts re-checks at connect time).
 * A short TTL on the attacker's record is irrelevant because no second lookup happens.
 */
export async function resolveAndPin(host: string, dns: DnsPort): Promise<PinnedAddress> {
  const cat = forbiddenHostnameCategory(host);
  if (cat) throw new LiveRefusal('target_name_forbidden', cat);

  let answers: ResolvedAddress[];
  try {
    answers = await dns.resolveAddresses(host);
  } catch {
    throw new LiveRefusal('dns_unresolvable');
  }
  if (answers.length === 0) throw new LiveRefusal('dns_unresolvable');
  if (answers.length > 16) throw new LiveRefusal('target_address_forbidden', 'too_many_records');

  for (const a of answers) {
    const v = classifyIp(a.address);
    if (!v.allowed) throw new LiveRefusal('target_address_forbidden', v.category);
  }
  // Prefer IPv4 when available: the broadest compatibility with target firewalls and the simplest policy.
  const chosen = answers.find((a) => a.family === 4) ?? answers[0]!;
  return { pinnedIp: chosen.address, family: chosen.family, all: answers.map((a) => a.address) };
}
