import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Tiny in-memory sliding-window limiter for the public SSO start/callback routes, keyed by client IP.
 * Per process: with N API instances an attacker gets N x the limit. TODO(shared limiter): move to Redis with the
 * password-login throttle (same follow-up as apps/api/src/auth/mfa/attempt-limiter.ts). The limits only bound
 * row creation in sso_login_states and IdP calls; the security of the flow does not depend on them.
 */
export class RateWindow {
  private readonly hits = new Map<string, number[]>();
  private static readonly MAX_KEYS = 20_000;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Records a hit and throws 429 when the key exceeded the limit inside the window. */
  hit(key: string, now: number = Date.now()): void {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.limit) {
      throw new HttpException({ message: 'Too many attempts. Try again in a few minutes.', code: 'rate_limited' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    if (!this.hits.has(key) && this.hits.size >= RateWindow.MAX_KEYS) {
      const first = this.hits.keys().next();
      if (!first.done) this.hits.delete(first.value);
    }
    this.hits.set(key, recent);
  }
}
