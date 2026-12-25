import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { ensureConnected } from '../plugins/redis.js';

export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

// Atomic sliding-window rate limiter using Redis Sorted Set.
// Shared across all API instances for exact 5 msgs / 10s enforcement.
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local maxCount = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local current = redis.call('ZCARD', key)

if current >= maxCount then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryMs = window
  if oldest[2] then
    retryMs = math.max(100, window - (now - tonumber(oldest[2])))
  end
  return {0, current, retryMs}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window + 2000)
return {1, current + 1, 0}
`;

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
}

export async function checkChatRateLimit(
  redis: Redis,
  matchId: string,
  userId: string,
  options?: { maxCount?: number; windowMs?: number },
): Promise<RateLimitResult> {
  const client = await ensureConnected(redis);
  const key = `krikbuzz:rl:chat:${matchId}:${userId}`;
  const now = Date.now();
  const windowMs = options?.windowMs ?? CHAT_RATE_LIMIT_WINDOW_MS;
  const maxCount = options?.maxCount ?? CHAT_RATE_LIMIT_MAX;
  const member = `${now}:${randomUUID()}`;

  const raw = (await client.eval(
    SLIDING_WINDOW_LUA,
    1,
    key,
    String(now),
    String(windowMs),
    String(maxCount),
    member,
  )) as [number, number, number];

  const allowed = Number(raw[0]) === 1;
  const count = Number(raw[1]);
  const retryMs = Number(raw[2] ?? 0);

  return {
    allowed,
    count,
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(retryMs / 1000)),
  };
}
