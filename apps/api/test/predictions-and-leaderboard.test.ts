import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { buildApp } from '../src/app.js';
import { classifyRunsBucket, scorePrediction } from '../src/domain/predictions.js';
import { signAccessToken } from '../src/lib/jwt.js';
import { createPredictionService } from '../src/services/prediction.service.js';
import { attachWsHub, type WsHubHandle } from '../src/ws/hub.js';

const prisma = new PrismaClient();
const predictionService = createPredictionService(prisma);

const runId = Date.now();
const MATCH_ID = `test-pred-${runId}`;
const USER_EXACT = `pred-exact-${runId}`;
const USER_ADJ = `pred-adj-${runId}`;
const USER_MISS = `pred-miss-${runId}`;

describe('Phase 6 prediction math', () => {
  it('classifies run buckets and awards 10 / 3 / 0 points accurately', () => {
    expect(classifyRunsBucket(0)).toBe('0-5');
    expect(classifyRunsBucket(5)).toBe('0-5');
    expect(classifyRunsBucket(6)).toBe('6-10');
    expect(classifyRunsBucket(10)).toBe('6-10');
    expect(classifyRunsBucket(11)).toBe('11+');
    expect(classifyRunsBucket(24)).toBe('11+');

    expect(scorePrediction('6-10', 8)).toEqual({
      points: 10,
      actualBucket: '6-10',
      isExact: true,
      isAdjacent: false,
    });
    expect(scorePrediction('6-10', 12)).toEqual({
      points: 3,
      actualBucket: '11+',
      isExact: false,
      isAdjacent: true,
    });
    expect(scorePrediction('0-5', 6)).toEqual({
      points: 3,
      actualBucket: '6-10',
      isExact: false,
      isAdjacent: true,
    });
    expect(scorePrediction('0-5', 11)).toEqual({
      points: 0,
      actualBucket: '11+',
      isExact: false,
      isAdjacent: false,
    });
    expect(scorePrediction('11+', 4)).toEqual({
      points: 0,
      actualBucket: '0-5',
      isExact: false,
      isAdjacent: false,
    });
  });
});

describe('Phase 6 predictions, locking, concurrency, partial overs & live WS leaderboard', () => {
  let app: FastifyInstance;
  let hub: WsHubHandle;
  let sub: Redis;
  let wsUrl = '';
  let adminToken = '';
  let exactToken = '';
  let adjToken = '';
  let missToken = '';

  beforeAll(async () => {
    sub = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
    app = await buildApp();
    hub = attachWsHub(app, { prisma, subscriber: sub });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    wsUrl = `ws://127.0.0.1:${port}/ws`;

    await prisma.user.createMany({
      data: [
        {
          id: USER_EXACT,
          email: `${USER_EXACT}@test.local`,
          passwordHash: 'h',
          name: 'Exact Fan',
          role: 'FAN',
        },
        {
          id: USER_ADJ,
          email: `${USER_ADJ}@test.local`,
          passwordHash: 'h',
          name: 'Adjacent Fan',
          role: 'FAN',
        },
        {
          id: USER_MISS,
          email: `${USER_MISS}@test.local`,
          passwordHash: 'h',
          name: 'Miss Fan',
          role: 'FAN',
        },
      ],
    });

    adminToken = await signAccessToken({
      sub: 'pred-admin',
      email: 'a@t.local',
      name: 'Admin',
      role: 'admin',
    });
    exactToken = await signAccessToken({
      sub: USER_EXACT,
      email: `${USER_EXACT}@test.local`,
      name: 'Exact Fan',
      role: 'fan',
    });
    adjToken = await signAccessToken({
      sub: USER_ADJ,
      email: `${USER_ADJ}@test.local`,
      name: 'Adjacent Fan',
      role: 'fan',
    });
    missToken = await signAccessToken({
      sub: USER_MISS,
      email: `${USER_MISS}@test.local`,
      name: 'Miss Fan',
      role: 'fan',
    });

    await prisma.match.create({
      data: {
        id: MATCH_ID,
        title: 'Prediction Test Match',
        teamA: 'Alpha',
        teamB: 'Beta',
        shortA: 'ALP',
        shortB: 'BET',
        venue: 'Test Arena',
        oversPerInnings: 2,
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

    await prisma.player.createMany({
      data: [
        {
          id: `${MATCH_ID}-a1`,
          matchId: MATCH_ID,
          name: 'A1',
          shortName: 'A1',
          team: 'ALP',
          role: 'BATTER',
          battingOrder: 1,
        },
        {
          id: `${MATCH_ID}-a2`,
          matchId: MATCH_ID,
          name: 'A2',
          shortName: 'A2',
          team: 'ALP',
          role: 'BATTER',
          battingOrder: 2,
        },
        {
          id: `${MATCH_ID}-b1`,
          matchId: MATCH_ID,
          name: 'B1',
          shortName: 'B1',
          team: 'BET',
          role: 'BOWLER',
          battingOrder: 1,
        },
        {
          id: `${MATCH_ID}-b2`,
          matchId: MATCH_ID,
          name: 'B2',
          shortName: 'B2',
          team: 'BET',
          role: 'BOWLER',
          battingOrder: 2,
        },
      ],
    });

    await prisma.match.update({
      where: { id: MATCH_ID },
      data: {
        strikerId: `${MATCH_ID}-a1`,
        nonStrikerId: `${MATCH_ID}-a2`,
        currentBowlerId: `${MATCH_ID}-b1`,
      },
    });

    await prisma.innings.create({
      data: {
        matchId: MATCH_ID,
        cycle: 1,
        inningsNumber: 1,
        battingTeam: 'ALP',
        bowlingTeam: 'BET',
        status: 'IN_PROGRESS',
      },
    });
  });

  afterAll(async () => {
    await hub.close();
    await app.close();
    await sub.quit();
    await prisma.match.deleteMany({ where: { id: MATCH_ID } });
    await prisma.user.deleteMany({ where: { id: { in: [USER_EXACT, USER_ADJ, USER_MISS] } } });
    await prisma.$disconnect();
  });

  it('requires authentication and validates bucket values', async () => {
    const unauth = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/predictions`,
      payload: { innings: 1, over: 1, bucket: '6-10' },
    });
    expect(unauth.statusCode).toBe(401);

    const badBucket = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/predictions`,
      headers: { authorization: `Bearer ${exactToken}` },
      payload: { innings: 1, over: 1, bucket: '5-9' },
    });
    expect(badBucket.statusCode).toBe(400);
  });

  it('allows strictly one prediction per fan per over under 5 concurrent submissions', async () => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        app.inject({
          method: 'POST',
          url: `/api/matches/${MATCH_ID}/predictions`,
          headers: { authorization: `Bearer ${exactToken}` },
          payload: { innings: 1, over: 1, bucket: '11+' },
        }),
      ),
    );

    const created = responses.filter((r) => r.statusCode === 201);
    const conflicts = responses.filter((r) => r.statusCode === 409);
    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(4);
    expect(conflicts.every((r) => r.json().error === 'DUPLICATE_PREDICTION')).toBe(true);
    expect(created[0]?.json().prediction.cycle).toBe(1);

    // Other users can predict the same over
    const adjRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/predictions`,
      headers: { authorization: `Bearer ${adjToken}` },
      payload: { innings: 1, over: 1, bucket: '6-10' },
    });
    const missRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/predictions`,
      headers: { authorization: `Bearer ${missToken}` },
      payload: { innings: 1, over: 1, bucket: '0-5' },
    });
    expect(adjRes.statusCode).toBe(201);
    expect(missRes.statusCode).toBe(201);
  });

  it('locks predictions at over start, scores 10/3/0, prevents double scoring, and broadcasts leaderboard via WS', async () => {
    const ws = new WebSocket(`${wsUrl}?matchId=${MATCH_ID}`);
    const wsMessages: Array<{
      type: string;
      status?: string;
      leaderboard?: Array<{ userId: string; points: number; rank: number }>;
    }> = [];
    ws.on('message', (d) => wsMessages.push(JSON.parse(String(d))));
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));

    // First ball of over 1 (FOUR -> 4 runs) locks over 1 predictions
    await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/simulate`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'step', outcome: 'FOUR' },
    });

    const lateRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/predictions`,
      headers: { authorization: `Bearer ${exactToken}` },
      payload: { innings: 1, over: 1, bucket: '0-5' },
    });
    expect(lateRes.statusCode).toBe(409);
    expect(lateRes.json().error).toBe('PREDICTION_LOCKED');

    // Finish over 1 with 5 more TWO balls -> total = 4 + 10 = 14 runs (bucket "11+")
    for (let i = 0; i < 5; i += 1) {
      await app.inject({
        method: 'POST',
        url: `/api/matches/${MATCH_ID}/simulate`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { action: 'step', outcome: 'TWO' },
      });
    }

    // Verify duplicate scoring is a strict no-op
    const rescore = await predictionService.scoreOverPredictions({
      matchId: MATCH_ID,
      cycle: 1,
      inningsNumber: 1,
      over: 1,
    });
    expect(rescore.scoredCount).toBe(0);

    // Verify leaderboard ranking (10, 3, 0)
    const lbRes = await app.inject({
      method: 'GET',
      url: `/api/matches/${MATCH_ID}/leaderboard`,
    });
    expect(lbRes.statusCode).toBe(200);
    const lb = lbRes.json().leaderboard as Array<{
      rank: number;
      userId: string;
      points: number;
      exactHits: number;
      adjacentHits: number;
    }>;
    expect(lb.map((e) => [e.rank, e.userId, e.points, e.exactHits, e.adjacentHits])).toEqual([
      [1, USER_EXACT, 10, 1, 0],
      [2, USER_ADJ, 3, 0, 1],
      [3, USER_MISS, 0, 0, 0],
    ]);

    // Verify WS received LOCKED, SCORED, and leaderboard broadcast
    await new Promise((r) => setTimeout(r, 200));
    expect(wsMessages.some((m) => m.type === 'prediction_update' && m.status === 'LOCKED')).toBe(
      true,
    );
    expect(wsMessages.some((m) => m.type === 'prediction_update' && m.status === 'SCORED')).toBe(
      true,
    );
    const wsLb = wsMessages.find((m) => m.type === 'leaderboard');
    expect(wsLb?.leaderboard?.[0]?.userId).toBe(USER_EXACT);
    expect(wsLb?.leaderboard?.[0]?.points).toBe(10);

    ws.close(1000);
  });

  it('scores partial final overs when innings ends mid-over (target chased)', async () => {
    // Finish innings 1 over 2 with dots -> target = 15
    for (let i = 0; i < 6; i += 1) {
      await app.inject({
        method: 'POST',
        url: `/api/matches/${MATCH_ID}/simulate`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { action: 'step', outcome: 'DOT' },
      });
    }

    // Submit prediction for innings 2, over 1 ("11+" -> will score 3 sixes = 18 in 3 balls -> partial over!)
    const predRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/predictions`,
      headers: { authorization: `Bearer ${adjToken}` },
      payload: { innings: 2, over: 1, bucket: '11+' },
    });
    expect(predRes.statusCode).toBe(201);

    // Chase target 15 in just 3 legal balls (3 x SIX = 18 runs, partial final over 0.3!)
    for (let i = 0; i < 3; i += 1) {
      await app.inject({
        method: 'POST',
        url: `/api/matches/${MATCH_ID}/simulate`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { action: 'step', outcome: 'SIX' },
      });
    }

    const myPreds = await app.inject({
      method: 'GET',
      url: `/api/matches/${MATCH_ID}/predictions/me`,
      headers: { authorization: `Bearer ${adjToken}` },
    });
    const inn2Pred = (
      myPreds.json().predictions as Array<{
        innings: number;
        over: number;
        status: string;
        points: number;
        actualRuns: number;
        actualBucket: string;
      }>
    ).find((p) => p.innings === 2 && p.over === 1);
    expect(inn2Pred?.status).toBe('SCORED');
    expect(inn2Pred?.actualRuns).toBe(18);
    expect(inn2Pred?.actualBucket).toBe('11+');
    expect(inn2Pred?.points).toBe(10);

    // Adjacent Fan now leads with 3 + 10 = 13 points!
    const lbRes = await app.inject({
      method: 'GET',
      url: `/api/matches/${MATCH_ID}/leaderboard`,
    });
    const top = lbRes.json().leaderboard[0];
    expect(top.userId).toBe(USER_ADJ);
    expect(top.points).toBe(13);
  });
});
