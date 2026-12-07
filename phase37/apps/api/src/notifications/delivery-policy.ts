import type { DeliveryErrorCode } from '@audit/shared';
import type { WebhookSendResult } from './webhook-http.client';

/**
 * Pure retry policy for outbound deliveries (no clock, no randomness unless injected), so it can be pinned by tests.
 *
 * Attempts: 1 initial + up to 5 retries = MAX_ATTEMPTS 6. Delays after attempt n (1-based): 1 min, 5 min, 30 min,
 * 2 h, 6 h (about 8.6 h in total), each with +-10% jitter so many failing endpoints do not retry in lock-step.
 * Retry: network errors, timeouts, HTTP 408, 429 and 5xx. Never retry: other 4xx (the receiver said no), 3xx
 * (redirects are not followed), a blocked target, a secret that cannot be decrypted.
 */
export const MAX_ATTEMPTS = 6;
export const BACKOFF_SECONDS = [60, 300, 1800, 7200, 21600] as const;
/** Failed attempts in a row after which a destination is switched off (and the owner can see why). */
export const AUTO_DISABLE_AFTER_FAILURES = 25;
export const ATTEMPT_TIMEOUT_MS = 10_000;

export function backoffSeconds(attemptsMade: number, rand: () => number = Math.random): number {
  const base = BACKOFF_SECONDS[Math.min(Math.max(attemptsMade, 1), BACKOFF_SECONDS.length) - 1]!;
  const jitter = 1 + (rand() * 0.2 - 0.1); // 0.9 .. 1.1
  return Math.round(base * jitter);
}

export type AttemptDecision =
  | { status: 'delivered'; errorCode: null; httpStatus: number; retryInSeconds: null }
  | { status: 'pending'; errorCode: DeliveryErrorCode; httpStatus: number | null; retryInSeconds: number }
  | { status: 'failed'; errorCode: DeliveryErrorCode; httpStatus: number | null; retryInSeconds: null };

/** attemptsMade INCLUDES the attempt being classified. */
export function classifyAttempt(result: WebhookSendResult, attemptsMade: number, rand: () => number = Math.random): AttemptDecision {
  if (result.kind === 'response' && result.status >= 200 && result.status < 300) {
    return { status: 'delivered', errorCode: null, httpStatus: result.status, retryInSeconds: null };
  }
  if (result.kind === 'blocked') return { status: 'failed', errorCode: 'blocked_target', httpStatus: null, retryInSeconds: null };

  let code: DeliveryErrorCode;
  let retryable: boolean;
  let httpStatus: number | null = null;
  if (result.kind === 'timeout') {
    code = 'timeout';
    retryable = true;
  } else if (result.kind === 'network') {
    code = 'network';
    retryable = true;
  } else {
    httpStatus = result.status;
    code = result.status >= 500 ? 'http_5xx' : 'http_4xx'; // 'http_4xx' also labels 1xx/3xx: not retryable, not success
    retryable = result.status >= 500 || result.status === 429 || result.status === 408;
  }
  if (!retryable || attemptsMade >= MAX_ATTEMPTS) return { status: 'failed', errorCode: code, httpStatus, retryInSeconds: null };
  return { status: 'pending', errorCode: code, httpStatus, retryInSeconds: backoffSeconds(attemptsMade, rand) };
}
