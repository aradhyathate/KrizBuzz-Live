import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { signAccessToken } from '../src/lib/jwt.js';
import { createPushService } from '../src/services/push.service.js';

const prisma = new PrismaClient();
const runId = Date.now();
const USER_ID = `push-user-${runId}`;
const MATCH_ID = `push-match-${runId}`;
const ENDPOINT_OK = `https://push.example.local/ok-${runId}`;
const ENDPOINT_GONE = `https://push.example.local/gone-${runId}`;

describe('Phase 12 Bonus 1 — Wicket Push Notifications', () => {
  let app: FastifyInstance;
  let redis: Redis;
  let userToken = '';

  beforeAll(async () => {
    redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
    app = await buildApp();
    await app.ready();

    await prisma.user.create({
      data: {
        id: USER_ID,
        email: `${USER_ID}@test.local`,
        passwordHash: 'h',
        name: 'Push Fan',
        role: 'FAN',
      },
    });
    userToken = await signAccessToken({
      sub: USER_ID,
      email: `${USER_ID}@test.local`,
      name: 'Push Fan',
      role: 'fan',
    });
  });

  afterAll(async () => {
    await prisma.pushSubscription.deleteMany({
      where: { endpoint: { in: [ENDPOINT_OK, ENDPOINT_GONE] } },
    });
    await prisma.user.deleteMany({ where: { id: USER_ID } });
    await redis.del(`krikbuzz:push:wicket:${MATCH_ID}:7`);
    await redis.quit();
    await app.close();
    await prisma.$disconnect();
  });

  it('exposes vapid public key status endpoint', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/push/vapid-public-key' });
    expect(res.statusCode).toBe(200);
    expect(typeof res.json().enabled).toBe('boolean');
  });

  it('requires auth, persists subscriptions, prevents duplicate wicket sends, and prunes 410 endpoints', async () => {
    const unauth = await app.inject({
      method: 'POST',
      url: '/api/push/subscribe',
      payload: { endpoint: ENDPOINT_OK, keys: { p256dh: 'abcdefghijkl', auth: '12345678' } },
    });
    expect(unauth.statusCode).toBe(401);

    const subOk = await app.inject({
      method: 'POST',
      url: '/api/push/subscribe',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        endpoint: ENDPOINT_OK,
        keys: { p256dh: 'valid-p256dh-key-data', auth: 'valid-auth-1' },
        matchId: MATCH_ID,
      },
    });
    expect(subOk.statusCode).toBe(201);

    const subGone = await app.inject({
      method: 'POST',
      url: '/api/push/subscribe',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        endpoint: ENDPOINT_GONE,
        keys: { p256dh: 'stale-p256dh-key-data', auth: 'stale-auth-1' },
        matchId: MATCH_ID,
      },
    });
    expect(subGone.statusCode).toBe(201);

    const sender = vi.fn(async (sub: { endpoint: string }) => {
      if (sub.endpoint === ENDPOINT_GONE) {
        const err = new Error('Gone') as Error & { statusCode: number };
        err.statusCode = 410;
        throw err;
      }
      return { statusCode: 201 };
    });

    const pushService = createPushService(prisma, { redis, sender });
    const first = await pushService.sendWicketNotifications({
      matchId: MATCH_ID,
      seq: 7,
      title: 'WICKET!',
      body: 'Batter out!',
      url: `/matches/${MATCH_ID}`,
      tag: `wicket-${MATCH_ID}-7`,
    });
    expect(first.sent).toBe(1);
    expect(first.pruned).toBe(1);
    expect(first.skippedDuplicate).toBe(false);

    // Duplicate send for same (matchId, seq) MUST be skipped cleanly
    const second = await pushService.sendWicketNotifications({
      matchId: MATCH_ID,
      seq: 7,
      title: 'WICKET!',
      body: 'Batter out!',
      url: `/matches/${MATCH_ID}`,
      tag: `wicket-${MATCH_ID}-7`,
    });
    expect(second.skippedDuplicate).toBe(true);
    expect(second.sent).toBe(0);

    // Confirm 410 endpoint was pruned from DB
    const goneRow = await prisma.pushSubscription.findUnique({
      where: { endpoint: ENDPOINT_GONE },
    });
    expect(goneRow).toBeNull();

    // Unsubscribe remaining endpoint cleanly
    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/push/subscribe',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { endpoint: ENDPOINT_OK },
    });
    expect(delRes.statusCode).toBe(200);
  });
});
