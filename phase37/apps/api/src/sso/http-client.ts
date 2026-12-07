import { lookup as dnsLookup } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { isBlockedAddress, assertSafeIdpUrl, UnsafeUrlError } from './url-safety';

/**
 * The only network seam of the SSO module. OidcClient depends on this interface, so tests inject a fake and
 * NOTHING in the specs touches the network. All calls are to the org's IdP.
 */
export interface SsoHttpClient {
  request(req: SsoHttpRequest): Promise<SsoHttpResponse>;
}
export type SsoHttpRequest = {
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  /** Already-encoded body (we only send application/x-www-form-urlencoded). */
  body?: string;
};
export type SsoHttpResponse = { status: number; body: string };

export const SSO_HTTP_TIMEOUT_MS = 5_000;
export const SSO_HTTP_MAX_BYTES = 1_000_000;

export class SsoHttpError extends Error {
  constructor(public readonly reason: string) {
    super(`sso_http:${reason}`);
  }
}

/**
 * Production implementation on node:https.
 *  - URL re-validated on every call (defence in depth after the save-time check).
 *  - DNS resolved by us through the `lookup` hook and EVERY returned address must be public; the socket then
 *    connects to that checked address (no second resolution, so no rebinding window).
 *  - No redirects are followed (a 3xx is an error): an IdP endpoint that redirects is either misconfigured or an
 *    attempt to bounce us to an internal URL.
 *  - 5 s timeout, 1 MB response cap, no cookies, no proxy.
 * TODO(pin on first install): confirm `lookup` option semantics (the `all` flag shape differs across Node majors;
 * the callback below handles both) on the Node version in .nvmrc.
 */
export class NodeSsoHttpClient implements SsoHttpClient {
  // No options on purpose: there is no switch that could weaken this client (tests use a fake client).
  request(req: SsoHttpRequest): Promise<SsoHttpResponse> {
    let url: URL;
    try {
      url = assertSafeIdpUrl(req.url);
    } catch (e) {
      return Promise.reject(new SsoHttpError(e instanceof UnsafeUrlError ? e.reason : 'bad_url'));
    }

    return new Promise<SsoHttpResponse>((resolve, reject) => {
      const r = httpsRequest(
        {
          protocol: 'https:',
          hostname: url.hostname,
          port: 443,
          path: `${url.pathname}${url.search}`,
          method: req.method,
          headers: { Accept: 'application/json', ...(req.headers ?? {}), ...(req.body !== undefined ? { 'Content-Length': String(Buffer.byteLength(req.body)) } : {}) },
          timeout: SSO_HTTP_TIMEOUT_MS,
          agent: false, // no shared keep-alive pool across organisations
          lookup: (hostname, options, cb) => {
            dnsLookup(hostname, { all: true, verbatim: true }, (err, addrs) => {
              if (err) return cb(err, '', 4);
              const list = Array.isArray(addrs) ? addrs : [];
              if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
                return cb(new Error('blocked_address'), '', 4);
              }
              const first = list[0]!;
              // Node >=20 may call lookup with {all:true}; answer in the shape it asked for.
              if ((options as { all?: boolean } | undefined)?.all) {
                (cb as unknown as (e: null, a: unknown) => void)(null, [first]);
              } else {
                cb(null, first.address, first.family);
              }
            });
          },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            res.resume();
            return reject(new SsoHttpError('redirect_refused'));
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size > SSO_HTTP_MAX_BYTES) {
              r.destroy();
              reject(new SsoHttpError('response_too_large'));
              return;
            }
            chunks.push(c);
          });
          res.on('end', () => resolve({ status, body: Buffer.concat(chunks).toString('utf8') }));
          res.on('error', () => reject(new SsoHttpError('network')));
        },
      );
      r.on('timeout', () => {
        r.destroy();
        reject(new SsoHttpError('timeout'));
      });
      r.on('error', (e) => reject(new SsoHttpError(e.message === 'blocked_address' ? 'blocked_address' : 'network')));
      if (req.body !== undefined) r.write(req.body);
      r.end();
    });
  }
}

/** DI token for the client, so the module can swap it. */
export const SSO_HTTP_CLIENT = Symbol('SSO_HTTP_CLIENT');
