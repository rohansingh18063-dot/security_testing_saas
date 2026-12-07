// Jest. Pure policy: randomness is injected so every number is exact.
import { AUTO_DISABLE_AFTER_FAILURES, BACKOFF_SECONDS, MAX_ATTEMPTS, backoffSeconds, classifyAttempt } from './delivery-policy';

const mid = () => 0.5; // jitter factor exactly 1.0
const low = () => 0; // 0.9
const high = () => 1; // 1.1

describe('backoffSeconds', () => {
  it('follows 60 s, 5 min, 30 min, 2 h, 6 h with no jitter at rand=0.5', () => {
    expect([1, 2, 3, 4, 5].map((n) => backoffSeconds(n, mid))).toEqual([60, 300, 1800, 7200, 21600]);
    expect([...BACKOFF_SECONDS]).toEqual([60, 300, 1800, 7200, 21600]);
  });
  it('jitter stays within +-10%', () => {
    expect(backoffSeconds(1, low)).toBe(54);
    expect(backoffSeconds(1, high)).toBe(66);
  });
  it('clamps out-of-range attempt numbers instead of throwing', () => {
    expect(backoffSeconds(0, mid)).toBe(60);
    expect(backoffSeconds(99, mid)).toBe(21600);
  });
});

describe('classifyAttempt', () => {
  it.each([200, 201, 204, 299])('HTTP %i is delivered', (status) => {
    expect(classifyAttempt({ kind: 'response', status }, 1, mid)).toEqual({ status: 'delivered', errorCode: null, httpStatus: status, retryInSeconds: null });
  });

  it.each([500, 502, 503, 504, 429, 408])('HTTP %i is retried', (status) => {
    const d = classifyAttempt({ kind: 'response', status }, 1, mid);
    expect(d.status).toBe('pending');
    expect(d.retryInSeconds).toBe(60);
    expect(d.httpStatus).toBe(status);
  });

  it.each([400, 401, 403, 404, 410, 422, 301, 302, 307])('HTTP %i is NOT retried (receiver said no, or a redirect we do not follow)', (status) => {
    expect(classifyAttempt({ kind: 'response', status }, 1, mid)).toMatchObject({ status: 'failed', retryInSeconds: null });
  });

  it('labels 5xx and 4xx families distinctly', () => {
    expect(classifyAttempt({ kind: 'response', status: 503 }, 1, mid).errorCode).toBe('http_5xx');
    expect(classifyAttempt({ kind: 'response', status: 404 }, 1, mid).errorCode).toBe('http_4xx');
  });

  it('timeouts and network errors are retried', () => {
    expect(classifyAttempt({ kind: 'timeout' }, 2, mid)).toMatchObject({ status: 'pending', errorCode: 'timeout', retryInSeconds: 300 });
    expect(classifyAttempt({ kind: 'network' }, 3, mid)).toMatchObject({ status: 'pending', errorCode: 'network', retryInSeconds: 1800 });
  });

  it('a blocked target is permanent: never retried', () => {
    expect(classifyAttempt({ kind: 'blocked' }, 1, mid)).toEqual({ status: 'failed', errorCode: 'blocked_target', httpStatus: null, retryInSeconds: null });
  });

  it(`gives up after ${MAX_ATTEMPTS} attempts even for retryable errors`, () => {
    expect(classifyAttempt({ kind: 'response', status: 503 }, MAX_ATTEMPTS - 1, mid).status).toBe('pending');
    expect(classifyAttempt({ kind: 'response', status: 503 }, MAX_ATTEMPTS, mid)).toMatchObject({ status: 'failed', retryInSeconds: null });
  });

  it('a success on the very last attempt is still a success', () => {
    expect(classifyAttempt({ kind: 'response', status: 200 }, MAX_ATTEMPTS, mid).status).toBe('delivered');
  });

  it('total retry window is about 8.6 hours', () => {
    const total = [...BACKOFF_SECONDS].reduce((a, b) => a + b, 0);
    expect(total).toBe(60 + 300 + 1800 + 7200 + 21600);
    expect(AUTO_DISABLE_AFTER_FAILURES).toBeGreaterThan(MAX_ATTEMPTS);
  });
});
