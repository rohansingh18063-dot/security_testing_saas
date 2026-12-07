import { HttpException, HttpStatus } from '@nestjs/common';

export const MFA_MAX_FAILURES = 5;
export const MFA_WINDOW_MS = 15 * 60 * 1000;
const MAX_KEYS = 50_000;

/**
 * Failed-attempt limiter for the second login step and for code-gated actions, keyed by user id.
 * In-memory and per process (the password throttle moves to Redis in Sprint 12 with its own
 * class; this one is deliberately independent so it has no dependency on that class's
 * constructor). With N API instances an attacker gets at most N x 5 guesses per 15 minutes,
 * against a 6-digit code that is also single-use per time step: acceptable until the shared
 * limiter lands (recorded in docs/integration/g1-api-mfa.md).
 */
export class MfaAttemptLimiter {
  private readonly failures = new Map<string, number[]>();

  assertAllowed(key: string, now: number = Date.now()): void {
    const recent = this.prune(key, now);
    if (recent.length >= MFA_MAX_FAILURES) {
      const retryAfter = Math.max(1, Math.ceil((recent[0]! + MFA_WINDOW_MS - now) / 1000));
      throw new HttpException(
        { message: 'Too many attempts. Try again later.', retryAfterSeconds: retryAfter },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  recordFailure(key: string, now: number = Date.now()): void {
    const recent = this.prune(key, now);
    recent.push(now);
    if (!this.failures.has(key) && this.failures.size >= MAX_KEYS) {
      const first = this.failures.keys().next();
      if (!first.done) this.failures.delete(first.value);
    }
    this.failures.set(key, recent);
  }

  reset(key: string): void {
    this.failures.delete(key);
  }

  private prune(key: string, now: number): number[] {
    const list = this.failures.get(key);
    if (!list) return [];
    const live = list.filter((t) => now - t < MFA_WINDOW_MS);
    if (live.length === 0) this.failures.delete(key);
    else this.failures.set(key, live);
    return [...live];
  }
}
