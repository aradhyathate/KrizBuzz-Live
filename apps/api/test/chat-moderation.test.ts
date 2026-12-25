import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { setLLMProviderForTests, type LLMProvider } from '../src/ai/index.js';
import { buildApp } from '../src/app.js';
import { signAccessToken } from '../src/lib/jwt.js';
import { createModerationService } from '../src/services/moderation.service.js';
import { attachWsHub, type WsHubHandle } from '../src/ws/hub.js';

const prisma = new PrismaClient();
const runId = Date.now();
const MATCH_ID = `test-chat-${runId}`;
const USER_MOD = `chat-mod-${runId}`;
const USER_RL = `chat-rl-${runId}`;

describe('Phase 7 fan chat, AI moderation, Redis rate limit & 2-instance WS broadcast', () => {
  let appA: FastifyInstance;
  let appB: FastifyInstance;
  let hubA: WsHubHandle;
  let hubB: WsHubHandle;
  let subA: Redis;
  let subB: Redis;
  let cleanupRedis: Redis;
  let urlB = '';
  let modToken = '';
  let rlToken = '';

  beforeAll(async () => {
    const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
    subA = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
    subB = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
    cleanupRedis = new Redis(redisUrl);

    appA = await buildApp();
    hubA = attachWsHub(appA, { prisma, subscriber: subA });
    await appA.listen({ port: 0, host: '127.0.0.1' });

    appB = await buildApp();
    hubB = attachWsHub(appB, { prisma, subscriber: subB });
    await appB.listen({ port: 0, host: '127.0.0.1' });
    const addrB = appB.server.address();
    const portB = typeof addrB === 'object' && addrB ? addrB.port : 0;
    urlB = `ws://127.0.0.1:${portB}/ws`;

    await prisma.user.createMany({
      data: [
        {
          id: USER_MOD,
          email: `${USER_MOD}@test.local`,
          passwordHash: 'h',
          name: 'Mod Fan',
          role: 'FAN',
        },
        {
          id: USER_RL,
          email: `${USER_RL}@test.local`,
          passwordHash: 'h',
          name: 'RL Fan',
          role: 'FAN',
        },
      ],
    });

    modToken = await signAccessToken({
      sub: USER_MOD,
      email: `${USER_MOD}@test.local`,
      name: 'Mod Fan',
      role: 'fan',
    });
    rlToken = await signAccessToken({
      sub: USER_RL,
      email: `${USER_RL}@test.local`,
      name: 'RL Fan',
      role: 'fan',
    });

    await prisma.match.create({
      data: {
        id: MATCH_ID,
        title: 'Chat Test Match',
        teamA: 'Alpha',
        teamB: 'Beta',
        shortA: 'ALP',
        shortB: 'BET',
        venue: 'Test Arena',
        oversPerInnings: 20,
        status: 'LIVE',
        isDemo: false,
        currentCycle: 1,
        currentSeq: 0,
        currentInnings: 1,
        currentOver: 1,
        currentLegalBall: 0,
        battingTeam: 'ALP',
        bowlingTeam: 'BET',
      },
    });
  });

  afterEach(() => {
    setLLMProviderForTests(null);
  });

  afterAll(async () => {
    await hubA.close();
    await hubB.close();
    await appA.close();
    await appB.close();
    await subA.quit();
    await subB.quit();
    await cleanupRedis.del(
      `krikbuzz:rl:chat:${MATCH_ID}:${USER_MOD}`,
      `krikbuzz:rl:chat:${MATCH_ID}:${USER_RL}`,
    );
    await cleanupRedis.quit();
    await prisma.match.deleteMany({ where: { id: MATCH_ID } });
    await prisma.user.deleteMany({ where: { id: { in: [USER_MOD, USER_RL] } } });
    await prisma.$disconnect();
  });

  it('requires authentication and validates message length', async () => {
    const unauth = await appA.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/chat`,
      payload: { text: 'Hello' },
    });
    expect(unauth.statusCode).toBe(401);

    const empty = await appA.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/chat`,
      headers: { authorization: `Bearer ${modToken}` },
      payload: { text: '    ' },
    });
    expect(empty.statusCode).toBe(400);

    const tooLong = await appA.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/chat`,
      headers: { authorization: `Bearer ${modToken}` },
      payload: { text: 'x'.repeat(501) },
    });
    expect(tooLong.statusCode).toBe(400);
  });

  it('blocks abusive messages with 422, skips DB save & WS broadcast, and logs redacted audit', async () => {
    const ws = new WebSocket(`${urlB}?matchId=${MATCH_ID}`);
    const received: Array<{ type: string; message?: { text: string } }> = [];
    ws.on('message', (d) => received.push(JSON.parse(String(d))));
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));

    // 1. Deterministic prefilter hit
    const prefilterBlocked = await appA.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/chat`,
      headers: { authorization: `Bearer ${modToken}` },
      payload: { text: 'you absolute idiot bastard' },
    });
    expect(prefilterBlocked.statusCode).toBe(422);
    expect(prefilterBlocked.json().error).toBe('MESSAGE_BLOCKED');

    // 2. LLM provider moderation block
    const blockingProvider: LLMProvider = {
      name: 'GEMINI',
      model: 'mock-gemini',
      async moderateChat() {
        return {
          allowed: false,
          category: 'harassment',
          confidence: 0.96,
          reason: 'Targeted harassment detected.',
          provider: 'GEMINI',
        };
      },
      async generateCommentary() {
        return 'ok';
      },
      async interpretQuestion() {
        return { intent: 'OUT_OF_SCOPE' };
      },
      async generateInningsSummary() {
        return { summaryText: 'ok summary text', highlights: ['a', 'b', 'c'] };
      },
    };
    setLLMProviderForTests(blockingProvider);

    const llmBlocked = await appA.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/chat`,
      headers: { authorization: `Bearer ${modToken}` },
      payload: { text: 'go away you are terrible at life' },
    });
    expect(llmBlocked.statusCode).toBe(422);
    expect(llmBlocked.json().error).toBe('MESSAGE_BLOCKED');

    // Ensure NEITHER blocked message was saved or broadcast
    const savedCount = await prisma.chatMessage.count({ where: { matchId: MATCH_ID } });
    expect(savedCount).toBe(0);
    await new Promise((r) => setTimeout(r, 150));
    expect(received.filter((m) => m.type === 'chat')).toHaveLength(0);

    // Ensure redacted audit logs exist
    const logs = await prisma.moderationLog.findMany({
      where: { matchId: MATCH_ID, verdict: 'BLOCK' },
    });
    expect(logs).toHaveLength(2);
    expect(logs.every((l) => l.excerptRedacted.includes('***'))).toBe(true);

    ws.close(1000);
  });

  it('persists approved messages and broadcasts across TWO API instances via Redis Pub/Sub', async () => {
    const wsOnB = new WebSocket(`${urlB}?matchId=${MATCH_ID}`);
    const received: Array<{ type: string; message?: { text: string; userName: string } }> = [];
    wsOnB.on('message', (d) => received.push(JSON.parse(String(d))));
    await new Promise<void>((resolve) => wsOnB.once('open', () => resolve()));

    // Wait for connected frame so subscription on Instance B is live
    await new Promise((r) => setTimeout(r, 150));

    const res = await appA.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/chat`,
      headers: { authorization: `Bearer ${modToken}` },
      payload: { text: 'What a cover drive from Rohit!' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().message.text).toBe('What a cover drive from Rohit!');

    await new Promise((r) => setTimeout(r, 200));
    const chatEvents = received.filter((m) => m.type === 'chat');
    expect(chatEvents).toHaveLength(1);
    expect(chatEvents[0]?.message?.text).toBe('What a cover drive from Rohit!');
    expect(chatEvents[0]?.message?.userName).toBe('Mod Fan');

    // History endpoint returns persisted message
    const histRes = await appB.inject({
      method: 'GET',
      url: `/api/matches/${MATCH_ID}/chat`,
    });
    expect(histRes.statusCode).toBe(200);
    expect(histRes.json().messages).toHaveLength(1);

    wsOnB.close(1000);
  });

  it('enforces shared Redis rate limit (5 msgs / 10s) across TWO API instances', async () => {
    // 3 messages on Instance A
    for (let i = 1; i <= 3; i += 1) {
      const r = await appA.inject({
        method: 'POST',
        url: `/api/matches/${MATCH_ID}/chat`,
        headers: { authorization: `Bearer ${rlToken}` },
        payload: { text: `Cheer from A #${i}` },
      });
      expect(r.statusCode).toBe(201);
    }

    // 2 messages on Instance B (total 5)
    for (let i = 4; i <= 5; i += 1) {
      const r = await appB.inject({
        method: 'POST',
        url: `/api/matches/${MATCH_ID}/chat`,
        headers: { authorization: `Bearer ${rlToken}` },
        payload: { text: `Cheer from B #${i}` },
      });
      expect(r.statusCode).toBe(201);
    }

    // 6th message on Instance B within 10s MUST return 429 + Retry-After
    const blocked = await appB.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/chat`,
      headers: { authorization: `Bearer ${rlToken}` },
      payload: { text: 'One too many!' },
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error).toBe('RATE_LIMIT_EXCEEDED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('handles AI provider outage safely in both open and closed fail modes', async () => {
    const failingProvider: LLMProvider = {
      name: 'GEMINI',
      model: 'down',
      async moderateChat() {
        throw new Error('Gemini 503 timeout');
      },
      async generateCommentary() {
        throw new Error('Gemini 503 timeout');
      },
      async interpretQuestion() {
        throw new Error('Gemini 503 timeout');
      },
      async generateInningsSummary() {
        throw new Error('Gemini 503 timeout');
      },
    };

    const openMod = createModerationService(prisma, {
      provider: failingProvider,
      failMode: 'open',
    });
    const openClean = await openMod.moderateAndAudit({
      matchId: MATCH_ID,
      userId: USER_MOD,
      text: 'Brilliant yorker!',
    });
    expect(openClean.allowed).toBe(true);
    expect(openClean.provider).toBe('FALLBACK');

    // Deterministic abuse is STILL blocked even when provider is down
    const openAbuse = await openMod.moderateAndAudit({
      matchId: MATCH_ID,
      userId: USER_MOD,
      text: 'kill yourself',
    });
    expect(openAbuse.allowed).toBe(false);
    expect(openAbuse.provider).toBe('PREFILTER');

    const closedMod = createModerationService(prisma, {
      provider: failingProvider,
      failMode: 'closed',
    });
    const closedResult = await closedMod.moderateAndAudit({
      matchId: MATCH_ID,
      userId: USER_MOD,
      text: 'Brilliant yorker!',
    });
    expect(closedResult.allowed).toBe(false);
  });
});
