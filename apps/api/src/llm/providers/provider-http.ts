import { ProviderError } from '../llm.errors';
import type { HttpClient, HttpRequest, HttpResponse } from '../llm.types';

/** Shared adapter plumbing. Nothing here ever puts a header, a key or a response body into an error. */

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** Retry-After in seconds (the form providers send) -> milliseconds, clamped to 0..60s. Dates are not interpreted. */
export function parseRetryAfterMs(headers: Record<string, string>): number | undefined {
  const raw = headers['retry-after'];
  if (raw === undefined) return undefined;
  const secs = Number(raw);
  if (!Number.isFinite(secs) || secs < 0) return undefined;
  return Math.min(60_000, Math.round(secs * 1000));
}

/** Sends the request; any transport failure or timeout becomes ProviderError('timeout'). */
export async function send(client: HttpClient, providerId: string, req: HttpRequest): Promise<HttpResponse> {
  try {
    return await client.request(req);
  } catch (e) {
    // A client that is not wired reports it explicitly so ops can tell it from a real network failure.
    if (e instanceof ProviderError) throw e;
    throw new ProviderError('timeout', providerId);
  }
}

/** Maps a non-2xx status to a ProviderError kind. */
export function failureFor(providerId: string, res: HttpResponse): ProviderError {
  const s = res.status;
  if (s === 429) return new ProviderError('rate_limited', providerId, parseRetryAfterMs(res.headers));
  if (s === 401 || s === 403) return new ProviderError('auth', providerId);
  if (s === 408 || s === 504) return new ProviderError('timeout', providerId);
  if (s === 400 || s === 404 || s === 413 || s === 422) return new ProviderError('bad_request', providerId);
  // 5xx, and anything unexpected (3xx would mean a redirect we never follow): treat as a server failure.
  return new ProviderError('server', providerId, parseRetryAfterMs(res.headers));
}

export function parseJsonObject(providerId: string, body: string): Record<string, unknown> {
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    throw new ProviderError('bad_response', providerId);
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ProviderError('bad_response', providerId);
  return v as Record<string, unknown>;
}

export function nonNegInt(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined;
}
