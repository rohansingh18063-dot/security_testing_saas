import { request } from 'node:https';
import { Inject, Injectable } from '@nestjs/common';
import { BlockedTargetError, DNS_RESOLVER, systemResolver, vetWebhookTarget, type DnsResolver } from './ssrf-guard';

export interface WebhookRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}

/** Outcome of one attempt. A non-2xx status is NOT an exception: the caller classifies it. */
export type WebhookSendResult = { kind: 'response'; status: number } | { kind: 'timeout' } | { kind: 'network' } | { kind: 'blocked' };

export interface WebhookHttpClient {
  post(req: WebhookRequest): Promise<WebhookSendResult>;
}
export const WEBHOOK_HTTP_CLIENT = Symbol('WEBHOOK_HTTP_CLIENT');

/** Response bytes we are willing to read (and discard). Bigger => the socket is destroyed. */
const MAX_RESPONSE_BYTES = 64 * 1024;

/**
 * The ONLY code that opens a connection to a customer-controlled URL.
 *  - vets the target (ssrf-guard) and connects to the VETTED IP, with SNI and certificate checks for the real
 *    hostname (servername), so a DNS answer that changes after vetting cannot redirect the connection;
 *  - TLS verification stays on (rejectUnauthorized is Node's default true; never disabled here);
 *  - never follows redirects (a 3xx is returned as a status and treated as a permanent failure);
 *  - reads and discards at most 64 KB of the response: the body is never stored, logged or shown;
 *  - hard total timeout via the request timeout plus an overall timer.
 * Nothing in this file logs.
 * TODO(pin on first install): the connect-by-IP-with-servername approach relies on Node's tls using `servername`
 * for certificate identity checks. Verify with an integration test against a local TLS server before enabling.
 */
@Injectable()
export class SafeHttpsWebhookClient implements WebhookHttpClient {
  constructor(@Inject(DNS_RESOLVER) private readonly resolver: DnsResolver = systemResolver) {}

  async post(req: WebhookRequest): Promise<WebhookSendResult> {
    let target;
    try {
      target = await vetWebhookTarget(req.url, this.resolver);
    } catch (e) {
      if (e instanceof BlockedTargetError) return { kind: 'blocked' };
      return { kind: 'network' };
    }
    const { url, addresses } = target;
    const ip = addresses[0]!; // all addresses were vetted; one is enough for a single attempt
    const hostname = url.hostname.replace(/^\[|\]$/g, '');

    return new Promise<WebhookSendResult>((resolve) => {
      let settled = false;
      const done = (r: WebhookSendResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(overall);
        resolve(r);
      };
      const overall = setTimeout(() => {
        clientReq.destroy();
        done({ kind: 'timeout' });
      }, req.timeoutMs);

      const clientReq = request(
        {
          host: ip.address,
          family: ip.family,
          port: 443,
          path: `${url.pathname}${url.search}`,
          method: 'POST',
          servername: hostname, // SNI + certificate identity use the real name, not the IP
          headers: {
            ...req.headers,
            host: url.host,
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(req.body, 'utf8')),
            'user-agent': 'audit-saas-webhook/1',
          },
          timeout: req.timeoutMs,
        },
        (res) => {
          let read = 0;
          res.on('data', (chunk: Buffer) => {
            read += chunk.length;
            if (read > MAX_RESPONSE_BYTES) res.destroy();
          });
          res.on('end', () => done({ kind: 'response', status: res.statusCode ?? 0 }));
          // A connection reset after the status line still tells us the status: the receiver answered.
          res.on('error', () => done(res.statusCode ? { kind: 'response', status: res.statusCode } : { kind: 'network' }));
          res.on('close', () => done(res.statusCode ? { kind: 'response', status: res.statusCode } : { kind: 'network' }));
        },
      );
      clientReq.on('timeout', () => {
        clientReq.destroy();
        done({ kind: 'timeout' });
      });
      clientReq.on('error', () => done({ kind: 'network' }));
      clientReq.end(req.body, 'utf8');
    });
  }
}
