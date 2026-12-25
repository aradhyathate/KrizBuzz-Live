import { Redis } from 'ioredis';
import { getEnv } from '../config/env.js';

let redisClient: Redis | null = null;
let redisPublisher: Redis | null = null;
let redisSubscriber: Redis | null = null;

function createRedisConnection(): Redis {
  const env = getEnv();
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: true,
  });
}

export function getRedis(): Redis {
  if (!redisClient) {
    redisClient = createRedisConnection();
  }
  return redisClient;
}

export function getRedisPublisher(): Redis {
  if (!redisPublisher) {
    redisPublisher = createRedisConnection();
  }
  return redisPublisher;
}

export function getRedisSubscriber(): Redis {
  if (!redisSubscriber) {
    redisSubscriber = new Redis(getEnv().REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: true,
    });
  }
  return redisSubscriber;
}

export async function ensureConnected(client: Redis): Promise<Redis> {
  if (client.status === 'wait') {
    await client.connect();
  }
  return client;
}

export function getBullMqConnectionOptions() {
  const url = new URL(getEnv().REDIS_URL);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password: url.password || undefined,
    maxRetriesPerRequest: null,
  };
}

export async function pingRedis(): Promise<boolean> {
  try {
    const client = await ensureConnected(getRedis());
    const res = await client.ping();
    return res === 'PONG';
  } catch {
    return false;
  }
}

async function closeClient(client: Redis | null): Promise<void> {
  if (!client) return;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

export async function disconnectRedis(): Promise<void> {
  const clients = [redisClient, redisPublisher, redisSubscriber];
  redisClient = null;
  redisPublisher = null;
  redisSubscriber = null;
  await Promise.all(clients.map((c) => closeClient(c)));
}
