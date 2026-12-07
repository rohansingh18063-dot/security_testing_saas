import { HttpException } from '@nestjs/common';
import { LoginThrottle, THROTTLE_MAX_ATTEMPTS, THROTTLE_WINDOW_MS, ThrottleRedis } from './login-throttle';

/** Minimal in-memory sorted-set fake of the ioredis subset the throttle uses (written, not run). */
class FakeRedis implements ThrottleRedis {
  sets = new Map<string, { score: number; member: string }[]>();
  ttl = new Map<string, number>();
  down = false;
  private check() {
    if (this.down) throw new (class ConnectionError extends Error {})('connection refused redis://secret@host');
  }
  async zremrangebyscore(key: string, _min: number | string, max: number | string) {
    this.check();
    const list = this.sets.get(key) ?? [];
    const kept = list.filter((e) => e.score > Number(max));
    this.sets.set(key, kept);
    return list.length - kept.length;
  }
  async zcard(key: string) {
    this.check();
    return (this.sets.get(key) ?? []).length;
  }
  async zrange(key: string, _s: number, _e: number, _w: 'WITHSCORES') {
    this.check();
    const first = [...(this.sets.get(key) ?? [])].sort((a, b) => a.score - b.score)[0];
    return first ? [first.member, String(first.score)] : [];
  }
  async zadd(key: string, score: number, member: string) {
    this.check();
    this.sets.set(key, [...(this.sets.get(key) ?? []), { score, member }]);
    return 1;
  }
  async pexpire(key: string, ms: number) {
    this.check();
    this.ttl.set(key, ms);
    return 1;
  }
  async del(key: string) {
    this.check();
    return this.sets.delete(key) ? 1 : 0;
  }
}

describe('LoginThrottle (Redis backed)', () => {
  const key = LoginThrottle.key('203.0.113.9', 'user@example.com');
  const T0 = 1_000_000;
  let redis: FakeRedis;
  let t: LoginThrottle;

  beforeEach(() => {
    redis = new FakeRedis();
    t = new LoginThrottle(redis);
  });

  it('allows 5 failures, then answers 429', async () => {
    for (let i = 0; i < THROTTLE_MAX_ATTEMPTS; i++) {
      await expect(t.assertAllowed(key, T0 + i)).resolves.toBeUndefined();
      await t.recordFailure(key, T0 + i);
    }
    await expect(t.assertAllowed(key, T0 + 10)).rejects.toMatchObject({ status: 429 });
    await expect(t.assertAllowed(key, T0 + 10)).rejects.toBeInstanceOf(HttpException);
  });

  it('slides: block lifts once the oldest failure leaves the 15 minute window', async () => {
    for (let i = 0; i < 5; i++) await t.recordFailure(key, T0 + i * 1000);
    await expect(t.assertAllowed(key, T0 + THROTTLE_WINDOW_MS - 1)).rejects.toBeInstanceOf(HttpException);
    await expect(t.assertAllowed(key, T0 + THROTTLE_WINDOW_MS)).resolves.toBeUndefined();
  });

  it('counts two failures in the same millisecond separately', async () => {
    for (let i = 0; i < 5; i++) await t.recordFailure(key, T0);
    expect(redis.sets.get(key)).toHaveLength(5);
  });

  it('hashes the key: no email or IP in the Redis key; case-insensitive email; per-IP budget', async () => {
    expect(key).toMatch(/^login:fail:[0-9a-f]{64}$/);
    expect(key).not.toContain('example.com');
    expect(key).not.toContain('203.0.113.9');
    expect(LoginThrottle.key('1.1.1.1', 'USER@Example.com')).toBe(LoginThrottle.key('1.1.1.1', ' user@example.com '));
    expect(LoginThrottle.key('2.2.2.2', 'user@example.com')).not.toBe(LoginThrottle.key('1.1.1.1', 'user@example.com'));
  });

  it('sets an expiry of one window on the key', async () => {
    await t.recordFailure(key, T0);
    expect(redis.ttl.get(key)).toBe(THROTTLE_WINDOW_MS);
  });

  it('reset clears the budget (successful login)', async () => {
    for (let i = 0; i < 5; i++) await t.recordFailure(key, T0);
    await t.reset(key);
    await expect(t.assertAllowed(key, T0)).resolves.toBeUndefined();
  });

  it('reports a positive retry-after in the 429 body', async () => {
    for (let i = 0; i < 5; i++) await t.recordFailure(key, T0);
    try {
      await t.assertAllowed(key, T0 + 1000);
      throw new Error('expected 429');
    } catch (e) {
      const body = (e as HttpException).getResponse() as { retryAfterSeconds: number };
      expect(body.retryAfterSeconds).toBeGreaterThan(0);
    }
  });

  it('fails OPEN when Redis is down: no throw, and the log carries the error class only', async () => {
    redis.down = true;
    const warn = jest.spyOn((t as unknown as { log: { warn: (m: string) => void } }).log, 'warn').mockImplementation();
    await expect(t.assertAllowed(key, T0)).resolves.toBeUndefined();
    await expect(t.recordFailure(key, T0)).resolves.toBeUndefined();
    await expect(t.reset(key)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    for (const call of warn.mock.calls) {
      expect(String(call[0])).not.toContain('secret@host');
      expect(String(call[0])).toContain('ConnectionError');
    }
  });
});

describe('LoginThrottle (in-memory fallback, no Redis provider)', () => {
  const key = LoginThrottle.key('203.0.113.9', 'user@example.com');
  const T0 = 1_000_000;

  it('blocks after 5 failures and lifts after the window', async () => {
    const t = new LoginThrottle();
    for (let i = 0; i < 5; i++) await t.recordFailure(key, T0 + i);
    await expect(t.assertAllowed(key, T0 + 10)).rejects.toMatchObject({ status: 429 });
    await expect(t.assertAllowed(key, T0 + THROTTLE_WINDOW_MS + 10)).resolves.toBeUndefined();
  });

  it('reset clears the budget', async () => {
    const t = new LoginThrottle();
    for (let i = 0; i < 5; i++) await t.recordFailure(key, T0);
    await t.reset(key);
    await expect(t.assertAllowed(key, T0)).resolves.toBeUndefined();
  });
});

describe('LoginThrottle shutdown', () => {
  it('quits the Redis connection on application shutdown', async () => {
    const quit = jest.fn().mockResolvedValue('OK');
    const disconnect = jest.fn();
    const t = new LoginThrottle({ ...new FakeRedis(), quit, disconnect } as unknown as ThrottleRedis);
    await t.onApplicationShutdown();
    expect(quit).toHaveBeenCalledTimes(1);
    expect(disconnect).not.toHaveBeenCalled();
  });

  it('falls back to disconnect when QUIT fails, and never throws', async () => {
    const quit = jest.fn().mockRejectedValue(new Error('closed'));
    const disconnect = jest.fn();
    const t = new LoginThrottle({ quit, disconnect } as unknown as ThrottleRedis);
    await expect(t.onApplicationShutdown()).resolves.toBeUndefined();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('is a no-op without a Redis connection', async () => {
    await expect(new LoginThrottle().onApplicationShutdown()).resolves.toBeUndefined();
  });
});
