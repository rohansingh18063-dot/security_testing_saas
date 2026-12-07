import { Logger, Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import IORedis from 'ioredis';
import type { Env } from '../config/env.schema';

/** Injection token for the Redis connection used by the login throttle. */
export const THROTTLE_REDIS = Symbol('THROTTLE_REDIS');

/**
 * Dedicated ioredis connection for the login throttle (separate from BullMQ's, which needs
 * maxRetriesPerRequest null and would make a down Redis hang login instead of failing fast).
 *
 * - enableOfflineQueue false: while disconnected, commands reject immediately instead of queueing.
 * - maxRetriesPerRequest 1: a command fails after one retry rather than waiting for reconnection.
 * - The 'error' listener is required: ioredis emits 'error' on connection problems and an
 *   unhandled 'error' event would crash the process. Only the error class is logged (no URL, which may hold a password).
 * The LoginThrottle fails OPEN when these commands reject (see login-throttle.ts).
 */
export const throttleRedisProvider: Provider = {
  provide: THROTTLE_REDIS,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>) => {
    const log = new Logger('ThrottleRedis');
    const client = new IORedis(config.get('REDIS_URL', { infer: true }), {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
    });
    client.on('error', (e: unknown) => {
      log.warn(`redis connection error (${e instanceof Error ? e.constructor.name : typeof e})`);
    });
    return client;
  },
};
