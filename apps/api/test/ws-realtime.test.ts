import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { buildApp } from '../src/app.js';
import { signAccessToken } from '../src/lib/jwt.js';
import { attachWsHub, type WsHubHandle } from '../src/ws/hub.js';
import { publishMatchEvent } from '../src/services/match-events.publisher.js';

const prisma = new PrismaClient();
const runId = Date.now();
const MATCH_ID = `test-ws-${runId}`;

interface ReceivedMsg {
  type: string;
  seq?: number;
  replayed?: boolean;
  count?: number;
  lastReplayedSeq?: number;
  [key: string]: unknown;
}

function connectWs(url: string): Promise<{
  ws: WebSocket;
  messages: ReceivedMsg[];
  waitFor: (
    predicate: (msgs: ReceivedMsg[]) => boolean,
    timeoutMs?: number,
  ) => Promise<ReceivedMsg[]>;
  waitForClose: (timeoutMs?: number) => Promise<number>;
}> {
  const ws = new WebSocket(url);
  const messages: ReceivedMsg[] = [];

  ws.on('message', (data) => {
    messages.push(JSON.parse(String(data)) as ReceivedMsg);
  });

  const waitFor = (predicate: (msgs: ReceivedMsg[]) => boolean, timeoutMs = 4000) =>
    new Promise<ReceivedMsg[]>((resolve, reject) => {
      const start = Date.now();
      const check = () => {
        if (predicate(messages)) return resolve(messages);
        if (Date.now() - start > timeoutMs) {
          return reject(
            new Error(
              `Timed out waiting for WS condition. Received ${messages.length} msgs: ${JSON.stringify(messages)}`,
            ),
          );
        }
        setTimeout(check, 20);
      };
      check();
    });

  const waitForClose = (timeoutMs = 3000) =>
    new Promise<number>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Timed out waiting for WS close')),
        timeoutMs,
      );
      ws.once('close', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });

  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve({ ws, messages, waitFor, waitForClose }));
    ws.once('error', reject);
    // Allow immediate close tests (4000/4004) to inspect close code even if opened then closed
  });
}

describe('Phase 5 WebSockets, replay, gap recovery & 2-instance Redis Pub/Sub', () => {
  let appA: FastifyInstance;
  let appB: FastifyInstance;
  let hubA: WsHubHandle;
  let hubB: WsHubHandle;
  let subA: Redis;
  let subB: Redis;
  let urlA = '';
  let urlB = '';
  let adminToken = '';

  beforeAll(async () => {
    const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
    subA = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
    subB = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });

    appA = await buildApp();
    hubA = attachWsHub(appA, { prisma, subscriber: subA });
    await appA.listen({ port: 0, host: '127.0.0.1' });
    const addrA = appA.server.address();
    const portA = typeof addrA === 'object' && addrA ? addrA.port : 0;
    urlA = `ws://127.0.0.1:${portA}/ws`;

    appB = await buildApp();
    hubB = attachWsHub(appB, { prisma, subscriber: subB });
    await appB.listen({ port: 0, host: '127.0.0.1' });
    const addrB = appB.server.address();
    const portB = typeof addrB === 'object' && addrB ? addrB.port : 0;
    urlB = `ws://127.0.0.1:${portB}/ws`;

    adminToken = await signAccessToken({
      sub: 'ws-test-admin',
      email: 'ws-admin@test.local',
      name: 'WS Admin',
      role: 'admin',
    });

    await prisma.match.create({
      data: {
        id: MATCH_ID,
        title: 'WS Test Match',
        teamA: 'Alpha',
        teamB: 'Beta',
        shortA: 'ALP',
        shortB: 'BET',
        venue: 'Test Arena',
        oversPerInnings: 5,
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
    await hubA.close();
    await hubB.close();
    await appA.close();
    await appB.close();
    await subA.quit();
    await subB.quit();
    await prisma.match.deleteMany({ where: { id: MATCH_ID } });
    await prisma.$disconnect();
  });

  it('rejects missing matchId (4000) and unknown match (4004)', async () => {
    const missing = await connectWs(urlA);
    expect(await missing.waitForClose()).toBe(4000);

    const unknown = await connectWs(`${urlA}?matchId=non-existent-match`);
    expect(await unknown.waitForClose()).toBe(4004);
  });

  it('delivers committed balls across TWO API instances via Redis Pub/Sub', async () => {
    const clientOnB = await connectWs(`${urlB}?matchId=${MATCH_ID}`);
    await clientOnB.waitFor((msgs) => msgs.some((m) => m.type === 'connected'));

    // Commit balls on Instance A
    for (const outcome of ['FOUR', 'ONE', 'SIX']) {
      const res = await appA.inject({
        method: 'POST',
        url: `/api/matches/${MATCH_ID}/simulate`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { action: 'step', outcome },
      });
      expect(res.statusCode).toBe(200);
    }

    // Client on Instance B must receive all 3 balls in order via Redis Pub/Sub
    await clientOnB.waitFor((msgs) => msgs.filter((m) => m.type === 'ball').length === 3);
    const balls = clientOnB.messages.filter((m) => m.type === 'ball');
    expect(balls.map((b) => b.seq)).toEqual([1, 2, 3]);
    expect(balls.every((b) => b.type === 'ball' && b.replayed === false)).toBe(true);

    // Ping/pong heartbeat message works
    clientOnB.ws.send(JSON.stringify({ type: 'ping' }));
    await clientOnB.waitFor((msgs) => msgs.some((m) => m.type === 'pong'));

    clientOnB.ws.close(1000);
  });

  it('serves GET /api/matches and GET /api/matches/:id/balls?since=<seq>', async () => {
    const matchesRes = await appA.inject({ method: 'GET', url: '/api/matches' });
    expect(matchesRes.statusCode).toBe(200);
    expect(matchesRes.json().matches.some((m: { id: string }) => m.id === MATCH_ID)).toBe(true);

    const ballsRes = await appA.inject({
      method: 'GET',
      url: `/api/matches/${MATCH_ID}/balls?since=1`,
    });
    expect(ballsRes.statusCode).toBe(200);
    const balls = ballsRes.json().balls as Array<{ seq: number }>;
    expect(balls.map((b) => b.seq)).toEqual([2, 3]);
  });

  it('replays missed balls strictly before live events with zero duplicates', async () => {
    // Reconnect with since=1 (balls 2 and 3 already committed)
    const reconnecting = await connectWs(`${urlB}?matchId=${MATCH_ID}&since=1`);
    await reconnecting.waitFor((msgs) => msgs.some((m) => m.type === 'replay_complete'));

    // Now emit ball 4 on Instance A
    await appA.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/simulate`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'step', outcome: 'TWO' },
    });

    await reconnecting.waitFor((msgs) => msgs.filter((m) => m.type === 'ball').length === 3);

    const replayDoneIdx = reconnecting.messages.findIndex((m) => m.type === 'replay_complete');
    const ballMsgs = reconnecting.messages
      .map((m, idx) => ({ m, idx }))
      .filter(({ m }) => m.type === 'ball');

    expect(ballMsgs.map(({ m }) => m.seq)).toEqual([2, 3, 4]);
    expect(ballMsgs[0]?.idx).toBeLessThan(replayDoneIdx);
    expect(ballMsgs[1]?.idx).toBeLessThan(replayDoneIdx);
    expect(ballMsgs[2]?.idx).toBeGreaterThan(replayDoneIdx);
    expect(ballMsgs[0]?.m.replayed).toBe(true);
    expect(ballMsgs[1]?.m.replayed).toBe(true);
    expect(ballMsgs[2]?.m.replayed).toBe(false);

    // Duplicate publish of seq 3 must be dropped
    await publishMatchEvent(MATCH_ID, {
      type: 'ball',
      matchId: MATCH_ID,
      cycle: 1,
      seq: 3,
      replayed: false,
      ball: (ballMsgs[1]!.m as { ball: never }).ball,
      scorecard: (ballMsgs[1]!.m as { scorecard: never }).scorecard,
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(reconnecting.messages.filter((m) => m.type === 'ball').map((m) => m.seq)).toEqual([
      2, 3, 4,
    ]);

    reconnecting.ws.close(1000);
  });

  it('supports client-initiated gap recovery via resync', async () => {
    const client = await connectWs(`${urlA}?matchId=${MATCH_ID}`);
    await client.waitFor((msgs) => msgs.some((m) => m.type === 'connected'));

    client.ws.send(JSON.stringify({ type: 'resync', since: 2 }));
    await client.waitFor((msgs) => msgs.some((m) => m.type === 'replay_complete'));

    const recovered = client.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
    expect(recovered).toEqual([3, 4]);

    client.ws.close(1000);
  });
});
