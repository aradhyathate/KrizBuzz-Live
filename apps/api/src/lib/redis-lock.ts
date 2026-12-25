import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';

const RENEW_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
else
  return 0
end
`;

const RELEASE_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

export interface DistributedLock {
  readonly key: string;
  readonly token: string;
  acquire(): Promise<boolean>;
  renew(): Promise<boolean>;
  release(): Promise<boolean>;
}

/**
 * Redis-backed distributed lease lock preventing duplicate simulator leaders
 * across multiple API/worker instances (G1).
 */
export function createRedisLock(redis: Redis, key: string, ttlMs = 8000): DistributedLock {
  const token = randomUUID();

  return {
    key,
    token,

    async acquire(): Promise<boolean> {
      const result = await redis.set(key, token, 'PX', ttlMs, 'NX');
      return result === 'OK';
    },

    async renew(): Promise<boolean> {
      const result = await redis.eval(RENEW_LUA, 1, key, token, String(ttlMs));
      return Number(result) === 1;
    },

    async release(): Promise<boolean> {
      const result = await redis.eval(RELEASE_LUA, 1, key, token);
      return Number(result) === 1;
    },
  };
}
