import { getRedisClient } from "./pubsub.js";

const DEFAULT_LIMIT = 5;
const DEFAULT_WINDOW_MS = 10_000;

// In-memory sliding window map used when Redis is unavailable.
const memoryWindows = new Map();

export function createMemoryRateLimiter({
  limit = DEFAULT_LIMIT,
  windowMs = DEFAULT_WINDOW_MS,
  now = () => Date.now(),
} = {}) {
  const buckets = new Map();

  return {
    check(key) {
      const ts = now();
      const cutoff = ts - windowMs;
      const entries = (buckets.get(key) || []).filter((t) => t > cutoff);

      if (entries.length >= limit) {
        const oldest = entries[0];
        const retryAfterMs = Math.max(100, oldest + windowMs - ts);
        buckets.set(key, entries);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
        };
      }

      entries.push(ts);
      buckets.set(key, entries);
      return {
        allowed: true,
        remaining: Math.max(0, limit - entries.length),
        retryAfterSec: 0,
      };
    },
    reset() {
      buckets.clear();
    },
  };
}

export async function checkSlidingWindowRateLimit(
  key,
  { limit = DEFAULT_LIMIT, windowMs = DEFAULT_WINDOW_MS } = {}
) {
  const redis = getRedisClient();
  const now = Date.now();
  const cutoff = now - windowMs;

  if (redis) {
    const redisKey = `rl:${key}`;
    const member = `${now}:${Math.random().toString(36).slice(2, 8)}`;

    const pipeline = redis.multi();
    pipeline.zremrangebyscore(redisKey, 0, cutoff);
    pipeline.zcard(redisKey);
    const results = await pipeline.exec();
    const currentCount = Number(results?.[1]?.[1] ?? 0);

    if (currentCount >= limit) {
      const oldest = await redis.zrange(redisKey, 0, 0, "WITHSCORES");
      const oldestScore = oldest.length >= 2 ? Number(oldest[1]) : now;
      const retryAfterMs = Math.max(100, oldestScore + windowMs - now);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    await redis
      .multi()
      .zadd(redisKey, now, member)
      .pexpire(redisKey, windowMs + 1_000)
      .exec();

    return {
      allowed: true,
      remaining: Math.max(0, limit - currentCount - 1),
      retryAfterSec: 0,
    };
  }

  // Single-instance in-memory fallback when Redis is not connected.
  const entries = (memoryWindows.get(key) || []).filter((t) => t > cutoff);
  if (entries.length >= limit) {
    const oldest = entries[0];
    const retryAfterMs = Math.max(100, oldest + windowMs - now);
    memoryWindows.set(key, entries);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.ceil(retryAfterMs / 1000),
    };
  }

  entries.push(now);
  memoryWindows.set(key, entries);
  return {
    allowed: true,
    remaining: Math.max(0, limit - entries.length),
    retryAfterSec: 0,
  };
}
