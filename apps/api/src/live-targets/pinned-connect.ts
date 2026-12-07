import * as http from 'node:http';
import * as https from 'node:https';
import type { LookupFunction } from 'node:net';
import { LIVE_MAX_REDIRECTS } from '@audit/shared';
import { classifyIp, parseIPv4, parseIPv6 } from './ip-policy';
import { LiveRefusal } from './target-validator';

/**
 * DNS-rebinding defence, step 2 (CONNECT-TIME re-check) and redirect policy.
 *
 * The design has three independent layers, so no single bug reopens the hole:
 *  1. resolveAndPin() fixed ONE public IP when the lease was issued (target-validator.ts).
 *  2. createPinnedLookup() below is installed as the socket `lookup` option: even if some library asks DNS for the
 *     host again, it receives ONLY the pinned IP, and that IP is re-classified right before use.
 *  3. assertPeerIsPinned() compares the socket's real remote address after connect with the pinned IP and aborts
 *     on any difference (covers proxies, happy-eyeballs fallbacks, and a library that ignores `lookup`).
 * The 5b worker MUST use these helpers (or the PinnedHttpClient below) for every request of a live run, and its
 * container network policy must independently block RFC1918/link-local/metadata egress (defence in depth, see
 * docs/live-gate-G5.md). TLS verification stays ON: servername = the target host, rejectUnauthorized = true.
 */

/** `lookup` option for net/tls/http(s) that can only ever return `pinnedIp`. */
export function createPinnedLookup(pinnedIp: string): LookupFunction {
  const verdict = classifyIp(pinnedIp);
  const family: 4 | 6 = parseIPv4(pinnedIp) ? 4 : parseIPv6(pinnedIp) ? 6 : 4;
  return (_hostname, options, callback) => {
    // Re-check at every use: the pinned value could have been tampered with in memory or by a caller bug.
    if (!verdict.allowed) {
      callback(new Error('pinned address is not allowed') as NodeJS.ErrnoException, '', family);
      return;
    }
    // Node >= 20 calls lookup with { all: true }; older paths expect a single address. Support both.
    if ((options as { all?: boolean }).all) {
      (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [
        { address: pinnedIp, family },
      ]);
    } else {
      callback(null, pinnedIp, family);
    }
  };
}

/** Throws if the connected socket's peer is not exactly the pinned IP. Call on the socket 'connect'/'secureConnect' event. */
export function assertPeerIsPinned(remoteAddress: string | undefined, pinnedIp: string): void {
  if (!remoteAddress) throw new LiveRefusal('target_address_forbidden', 'peer_unknown');
  // Dual-stack sockets report IPv4 peers as ::ffff:a.b.c.d; normalise only that one known form.
  const peer = remoteAddress.startsWith('::ffff:') ? remoteAddress.slice(7) : remoteAddress;
  if (peer !== pinnedIp) throw new LiveRefusal('target_address_forbidden', 'peer_mismatch');
}

export interface OriginRef {
  scheme: 'https' | 'http';
  host: string;
  port: number;
}

export type RedirectDecision =
  | { follow: true; path: string }
  | { follow: false; category: 'too_many_hops' | 'cross_origin' | 'bad_location' | 'scheme_change' };

/**
 * Redirect policy for verification and scans. A redirect is followed ONLY when:
 *  - hops so far < LIVE_MAX_REDIRECTS (default 3);
 *  - the Location resolves to the SAME origin (scheme, host, port). Ownership was proven for this origin and the IP
 *    was pinned for this host, so a hop to any other host/port/scheme (including http<->https) is refused, not
 *    "re-validated". To scan the redirect destination the user must add it as its own verified target.
 * Returns the path+query to request next (relative, so the pinned connection is reused).
 */
export function evaluateRedirect(current: OriginRef, location: string | undefined, hopsSoFar: number): RedirectDecision {
  if (hopsSoFar >= LIVE_MAX_REDIRECTS) return { follow: false, category: 'too_many_hops' };
  if (!location || location.length > 2048) return { follow: false, category: 'bad_location' };
  let next: URL;
  try {
    const base = `${current.scheme}://${current.host}${defaultPort(current) ? '' : `:${current.port}`}`;
    next = new URL(location, base);
  } catch {
    return { follow: false, category: 'bad_location' };
  }
  if (next.protocol !== `${current.scheme}:`) return { follow: false, category: 'scheme_change' };
  const nextPort = next.port === '' ? (current.scheme === 'https' ? 443 : 80) : Number(next.port);
  if (next.hostname.toLowerCase() !== current.host || nextPort !== current.port || next.username || next.password) {
    return { follow: false, category: 'cross_origin' };
  }
  return { follow: true, path: `${next.pathname}${next.search}` };
}

const defaultPort = (o: OriginRef): boolean => (o.scheme === 'https' ? o.port === 443 : o.port === 80);

// ------------------------------------------------------------- pinned fetch
export interface PinnedFetchRequest {
  origin: OriginRef;
  pinnedIp: string;
  path: string;
  maxBodyBytes: number;
  timeoutMs: number;
}

export interface PinnedFetchResponse {
  status: number;
  location?: string;
  /** UTF-8 text, truncated to maxBodyBytes. Remote content: treat as untrusted, never store or log it. */
  body: string;
  truncated: boolean;
}

/** Injectable so ownership checks are unit-testable without any network. */
export interface HttpFetchPort {
  getOnce(req: PinnedFetchRequest): Promise<PinnedFetchResponse>;
}

/**
 * Real implementation of HttpFetchPort: one GET, no automatic redirects, connects only to the pinned IP.
 * Written against the documented Node http/https API (agent `lookup`, `servername`, response 'end');
 * TODO(pin on first install): verify behaviour on the pinned Node version (.nvmrc) when this is first run.
 */
export class PinnedHttpClient implements HttpFetchPort {
  getOnce(req: PinnedFetchRequest): Promise<PinnedFetchResponse> {
    const { origin, pinnedIp } = req;
    return new Promise((resolve, reject) => {
      const lib = origin.scheme === 'https' ? https : http;
      const hostHeader = defaultPort(origin) ? origin.host : `${origin.host}:${origin.port}`;
      const request = lib.request(
        {
          // Connect to the literal pinned IP; the Host header and TLS SNI still carry the real name.
          host: pinnedIp,
          port: origin.port,
          method: 'GET',
          path: req.path,
          lookup: createPinnedLookup(pinnedIp),
          headers: { Host: hostHeader, 'User-Agent': 'audit-verifier/1.0', Accept: 'text/plain,*/*;q=0.1' },
          ...(origin.scheme === 'https' ? { servername: origin.host, rejectUnauthorized: true } : {}),
          timeout: req.timeoutMs,
        },
        (res) => {
          try {
            assertPeerIsPinned(res.socket.remoteAddress, pinnedIp);
          } catch (e) {
            res.destroy();
            reject(e);
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          let truncated = false;
          res.on('data', (c: Buffer) => {
            if (truncated) return;
            size += c.length;
            if (size > req.maxBodyBytes) {
              truncated = true;
              chunks.push(c.subarray(0, c.length - (size - req.maxBodyBytes)));
              res.destroy(); // stop reading a huge body
              return;
            }
            chunks.push(c);
          });
          const done = () =>
            resolve({
              status: res.statusCode ?? 0,
              location: typeof res.headers.location === 'string' ? res.headers.location : undefined,
              body: Buffer.concat(chunks).toString('utf8'),
              truncated,
            });
          res.on('end', done);
          res.on('close', done); // also fires after our destroy(); resolve is idempotent
          res.on('error', () => done());
        },
      );
      request.on('timeout', () => request.destroy(new Error('timeout')));
      request.on('error', (err) => reject(err));
      request.end();
    });
  }
}
