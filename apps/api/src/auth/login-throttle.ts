import { createHash, randomBytes } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
  Optional,
} from '@nestjs/common';
import { THROTTLE_REDIS } from './redis.provider';

export const THROTTLE_MAX_ATTEMPTS = 5;
export const THROTTLE_WINDOW_MS = 15 * 60 * 1000;
// Hard cap on tracked keys in the in-memory fallback (unit tests / no Redis provider wired).
const MAX_KEYS = 50_000;

/** The subset of ioredis used here, so tests can pass a small fake. */
export interface ThrottleRedis {
  zremrangebyscore(key: string, min: number | string, max: number | string): Promise<number>;
  zcard(key: string): Promise<number>;
  zrange(key: string, start: number, stop: number, withScores: 'WITHSCORES'): Promise<string[]>;
  zadd(key: string, score: number, member: string): Promise<number | string>;
  pexpire(key: string, ms: number): Promise<number>;
  del(key: string): Promise<number>;
  /** Graceful close (ioredis QUIT). Optional so small test fakes need not implement it. */
  quit?(): Promise<unknown>;
  /** Hard close, used if QUIT fails. */
  disconnect?(): void;
}

/**
 * Sliding-window limiter for FAILED logins, keyed by IP + email.
 *
 * Storage: a Redis sorted set per key (score = failure time in ms). Only failures are recorded;
 * 5 failures inside 15 minutes block further attempts (429) until the oldest ages out. A success
 * clears the key. The key is "login:fail:" + sha256(ip + ':' + lowercased email), so neither the
 * email nor the IP appears in Redis. The set also gets a PEXPIRE of one window, so idle keys vanish.
 *
 * FAIL-OPEN DECISION: if Redis is unreachable, the limiter allows the attempt and logs a warning
 * with the error class only. Reason: a Redis outage must not lock every user out of the product
 * (availability). The cost is that brute-force protection is off during the outage; password
 * hashing cost (argon2/scrypt) and monitoring of the warn log are the remaining defences. Switching
 * to fail-closed means rethrowing in the catch blocks below.
 *
 * Without a Redis connection (e.g. `new LoginThrottle()` in unit tests) it uses a per-process
 * in-memory map with identical semantics.
 *
 * API CHANGE: assertAllowed / recordFailure / reset now return Promises (Redis is async). Callers
 * must `await` them; see docs/integration/g3-api-session-throttle.md.
 */
@Injectable()
export class LoginThrottle implements OnApplicationShutdown {
  private readonly log = new Logger(LoginThrottle.name);
  private readonly failures = new Map<string, number[]>();

  constructor(@Optional() @Inject(THROTTLE_REDIS) private readonly redis?: ThrottleRedis) {}

  /** Closes the Redis connection on application shutdown (needs app.enableShutdownHooks()). */
  async onApplicationShutdown(): Promise<void> {
    const r = this.redis;
    if (!r) return;
    try {
      await r.quit?.();
    } catch {
      r.disconnect?.();
    }
  }

  /** Hashed so no email/IP is stored in Redis. Case-insensitive on email, separate per IP. */
  static key(ip: string | undefined, email: string): string {
    const digest = createHash('sha256')
      .update(`${ip ?? 'unknown'}:${email.trim().toLowerCase()}`)
      .digest('hex');
    return `login:fail:${digest}`;
  }

  /** Throws HTTP 429 when the key is over budget. Call BEFORE doing any password work. */
  async assertAllowed(key: string, now: number = Date.now()): Promise<void> {
    const oldest = await this.oldestIfBlocked(key, now);
    if (oldest !== null) {
      const retryAfter = Math.max(1, Math.ceil((oldest + THROTTLE_WINDOW_MS - now) / 1000));
      throw new HttpException(
        { message: 'Too many attempts. Try again later.', retryAfterSeconds: retryAfter },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async recordFailure(key: string, now: number = Date.now()): Promise<void> {
    if (!this.redis) return this.memRecord(key, now);
    try {
      await this.redis.zremrangebyscore(key, 0, now - THROTTLE_WINDOW_MS);
      // Unique member so two failures in the same millisecond are both counted.
      await this.redis.zadd(key, now, `${now}:${randomBytes(4).toString('hex')}`);
      await this.redis.pexpire(key, THROTTLE_WINDOW_MS);
    } catch (e) {
      this.warnOpen(e);
    }
  }

  async reset(key: string): Promise<void> {
    if (!this.redis) {
      this.failures.delete(key);
      return;
    }
    try {
      await this.redis.del(key);
    } catch (e) {
      this.warnOpen(e);
    }
  }

  /** Returns the oldest in-window failure time when blocked, else null. Fails open on Redis errors. */
  private async oldestIfBlocked(key: string, now: number): Promise<number | null> {
    if (!this.redis) return this.memOldestIfBlocked(key, now);
    try {
      await this.redis.zremrangebyscore(key, 0, now - THROTTLE_WINDOW_MS);
      const count = await this.redis.zcard(key);
      if (count < THROTTLE_MAX_ATTEMPTS) return null;
      const first = await this.redis.zrange(key, 0, 0, 'WITHSCORES');
      const score = Number(first[1]);
      return Number.isFinite(score) ? score : now;
    } catch (e) {
      this.warnOpen(e);
      return null;
    }
  }

  // Error class only: error messages from ioredis can contain the connection URL.
  private warnOpen(e: unknown): void {
    this.log.warn(
      `login throttle: redis unavailable (${e instanceof Error ? e.constructor.name : typeof e}); failing open`,
    );
  }

  // ---- in-memory fallback ----

  private memRecord(key: string, now: number): void {
    const recent = this.memPrune(key, now);
    recent.push(now);
    if (!this.failures.has(key) && this.failures.size >= MAX_KEYS) {
      // Map keeps insertion order, so the first key is the stalest-inserted one.
      const first = this.failures.keys().next();
      if (!first.done) this.failures.delete(first.value);
    }
    this.failures.set(key, recent);
  }

  private memOldestIfBlocked(key: string, now: number): number | null {
    const recent = this.memPrune(key, now);
    return recent.length >= THROTTLE_MAX_ATTEMPTS ? recent[0]! : null;
  }

  private memPrune(key: string, now: number): number[] {
    const list = this.failures.get(key);
    if (!list) return [];
    const live = list.filter((t) => now - t < THROTTLE_WINDOW_MS);
    if (live.length === 0) this.failures.delete(key);
    else this.failures.set(key, live);
    return [...live];
  }
}
