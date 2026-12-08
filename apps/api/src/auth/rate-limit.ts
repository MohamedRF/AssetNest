import type { AppConfig } from '@assetnest/config';
import { Redis } from 'ioredis';

/**
 * Fixed-window rate-limit stores. Redis (when REDIS_URL is configured) makes
 * limits hold across API replicas; the in-memory store is the single-instance
 * fallback used in tests and small self-hosted deployments.
 */

export const RATE_LIMIT_STORE = 'RATE_LIMIT_STORE';

export interface RateLimitStore {
  /** Increment and return the current count plus seconds until the window resets. */
  increment(key: string, windowSec: number): Promise<{ count: number; retryAfterSec: number }>;
}

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  async increment(key: string, windowSec: number): Promise<{ count: number; retryAfterSec: number }> {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowSec * 1000 });
      return { count: 1, retryAfterSec: windowSec };
    }
    existing.count += 1;
    return { count: existing.count, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
  }
}

export class RedisRateLimitStore implements RateLimitStore {
  private readonly client: Redis;

  constructor(redisUrl: string) {
    this.client = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      commandTimeout: 2000,
    });
    // Connection errors surface as failed increments (the guard fails open);
    // never let an idle-client error crash the process.
    this.client.on('error', () => undefined);
  }

  async increment(key: string, windowSec: number): Promise<{ count: number; retryAfterSec: number }> {
    const redisKey = `assetnest:rl:${key}`;
    const count = await this.client.incr(redisKey);
    if (count === 1) {
      await this.client.expire(redisKey, windowSec);
    }
    const ttl = await this.client.ttl(redisKey);
    return { count, retryAfterSec: ttl > 0 ? ttl : windowSec };
  }
}

export function createRateLimitStore(config: AppConfig): RateLimitStore {
  return config.REDIS_URL ? new RedisRateLimitStore(config.REDIS_URL) : new MemoryRateLimitStore();
}
