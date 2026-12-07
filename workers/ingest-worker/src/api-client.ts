import type { IngestResultRequest } from '@audit/shared';

export class NonRetryableError extends Error {}

export interface PostResultOpts {
  baseUrl: string;
  token: string;
  body: IngestResultRequest;
  maxAttempts?: number;
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * POSTs the ingest result. Retries with exponential backoff on network errors
 * and 5xx; a 4xx is final (a bad token or body will not improve on retry).
 * The endpoint is idempotent, so a retry after a lost response is safe.
 */
export async function postIngestResult(o: PostResultOpts): Promise<void> {
  const f = o.fetchImpl ?? fetch;
  const max = o.maxAttempts ?? 5;
  const base = o.baseDelayMs ?? 500;
  const url = `${o.baseUrl.replace(/\/+$/, '')}/v1/internal/ingest/result`;
  let lastErr = 'unknown';
  for (let attempt = 1; attempt <= max; attempt++) {
    try {
      const res = await f(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ingest-token': o.token },
        body: JSON.stringify(o.body),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return;
      if (res.status >= 400 && res.status < 500) {
        throw new NonRetryableError(`API rejected ingest result with status ${res.status}`);
      }
      lastErr = `status ${res.status}`;
    } catch (err) {
      if (err instanceof NonRetryableError) throw err;
      lastErr = err instanceof Error ? err.name : 'network error';
    }
    if (attempt < max) await sleep(base * 2 ** (attempt - 1));
  }
  throw new Error(`Could not deliver ingest result after ${max} attempts (${lastErr})`);
}
