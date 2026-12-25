import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  computeEventCode,
  computeRequiredRunRate,
  computeRunRate,
  formatOvers,
  isBowlerWicket,
  isLegalDelivery,
  shouldRotateStrike,
} from '../src/domain/cricket.js';
import { signAccessToken } from '../src/lib/jwt.js';
import { createRedisLock } from '../src/lib/redis-lock.js';
import { createScoringEngineService } from '../src/services/scoring-engine.service.js';

const prisma = new PrismaClient();
const scoring = createScoringEngineService(prisma);

const runId = Date.now();
const MATCH_ID = `test-score-${runId}`;
const DEMO_LOOP_MATCH_ID = `test-loop-${runId}`;
const LOCK_KEY = `krikbuzz:lock:sim:test-${runId}`;

describe('Phase 4 cricket domain pure calculations', () => {
  it('computes legal delivery rules accurately', () => {
    expect(isLegalDelivery('NONE')).toBe(true);
    expect(isLegalDelivery('BYE')).toBe(true);
    expect(isLegalDelivery('LEG_BYE')).toBe(true);
    expect(isLegalDelivery('WIDE')).toBe(false);
    expect(isLegalDelivery('NO_BALL')).toBe(false);
  });

  it('formats overs and computes run rates accurately', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(13)).toBe('2.1');
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(12, 6)).toBe(12);
    expect(computeRunRate(10, 7)).toBe(8.57);
    expect(computeRequiredRunRate(10, 6, 2, 21)).toBe(11);
    expect(computeRequiredRunRate(21, 6, 2, 21)).toBe(0);
  });

  it('computes event codes, wicket credit, and strike rotation', () => {
    expect(
      computeEventCode({ extraType: 'NONE', runsBat: 6, runsExtras: 0, isWicket: false }),
    ).toBe('6');
    expect(
      computeEventCode({ extraType: 'WIDE', runsBat: 0, runsExtras: 1, isWicket: false }),
    ).toBe('Wd');
    expect(
      computeEventCode({ extraType: 'NO_BALL', runsBat: 4, runsExtras: 1, isWicket: false }),
    ).toBe('5Nb');
    expect(
      computeEventCode({ extraType: 'LEG_BYE', runsBat: 0, runsExtras: 2, isWicket: false }),
    ).toBe('2Lb');
    expect(computeEventCode({ extraType: 'NONE', runsBat: 0, runsExtras: 0, isWicket: true })).toBe(
      'W',
    );

    expect(isBowlerWicket('BOWLED')).toBe(true);
    expect(isBowlerWicket('CAUGHT')).toBe(true);
    expect(isBowlerWicket('RUN_OUT')).toBe(false);

    expect(shouldRotateStrike({ extraType: 'NONE', runsBat: 1, runsExtras: 0 })).toBe(true);
    expect(shouldRotateStrike({ extraType: 'NONE', runsBat: 3, runsExtras: 0 })).toBe(true);
    expect(shouldRotateStrike({ extraType: 'NONE', runsBat: 4, runsExtras: 0 })).toBe(false);
    expect(shouldRotateStrike({ extraType: 'WIDE', runsBat: 0, runsExtras: 1 })).toBe(false);
    expect(shouldRotateStrike({ extraType: 'WIDE', runsBat: 0, runsExtras: 2 })).toBe(true);
    expect(shouldRotateStrike({ extraType: 'BYE', runsBat: 0, runsExtras: 1 })).toBe(true);
  });
});

async function seedTestMatch(matchId: string, opts: { oversPerInnings: number; isDemo: boolean }) {
  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Phase 4 Test Match',
      teamA: 'Alpha',
      teamB: 'Beta',
      shortA: 'ALP',
      shortB: 'BET',
      venue: 'Test Ground',
      oversPerInnings: opts.oversPerInnings,
      status: 'LIVE',
      isDemo: opts.isDemo,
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
      ...Array.from({ length: 11 }, (_, i) => ({
        id: `${matchId}-alp-${i + 1}`,
        matchId,
        name: `Alpha Player ${i + 1}`,
        shortName: `A. P${i + 1}`,
        team: 'ALP',
        role: i >= 7 ? ('BOWLER' as const) : ('BATTER' as const),
        battingOrder: i + 1,
      })),
      ...Array.from({ length: 11 }, (_, i) => ({
        id: `${matchId}-bet-${i + 1}`,
        matchId,
        name: `Beta Player ${i + 1}`,
        shortName: `B. P${i + 1}`,
        team: 'BET',
        role: i >= 7 ? ('BOWLER' as const) : ('BATTER' as const),
        battingOrder: i + 1,
      })),
    ],
  });

  await prisma.match.update({
    where: { id: matchId },
    data: {
      strikerId: `${matchId}-alp-1`,
      nonStrikerId: `${matchId}-alp-2`,
      currentBowlerId: `${matchId}-bet-11`,
    },
  });

  await prisma.innings.create({
    data: {
      matchId,
      cycle: 1,
      inningsNumber: 1,
      battingTeam: 'ALP',
      bowlingTeam: 'BET',
      status: 'IN_PROGRESS',
    },
  });

  await prisma.simulatorState.create({
    data: { matchId, enabled: true, isPaused: false, intervalMs: 2000 },
  });
}

describe('Phase 4 scoring engine, transitions, leader lock & admin endpoint', () => {
  let app: FastifyInstance;
  let redisA: Redis;
  let redisB: Redis;
  let adminToken = '';
  let fanToken = '';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    redisA = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
    redisB = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');

    adminToken = await signAccessToken({
      sub: 'test-admin',
      email: 'admin@test.local',
      name: 'Admin',
      role: 'admin',
    });
    fanToken = await signAccessToken({
      sub: 'test-fan',
      email: 'fan@test.local',
      name: 'Fan',
      role: 'fan',
    });

    await seedTestMatch(MATCH_ID, { oversPerInnings: 2, isDemo: false });
    await seedTestMatch(DEMO_LOOP_MATCH_ID, { oversPerInnings: 1, isDemo: true });
  });

  afterAll(async () => {
    await prisma.match.deleteMany({ where: { id: { in: [MATCH_ID, DEMO_LOOP_MATCH_ID] } } });
    await redisA.del(LOCK_KEY);
    await redisA.quit();
    await redisB.quit();
    await app.close();
    await prisma.$disconnect();
  });

  it('scores 0, 1, 2, 3, 4, 6 runs and extras accurately across an over', async () => {
    const seq0 = await scoring.playNextDelivery(MATCH_ID, { outcome: 'DOT' });
    const seq1 = await scoring.playNextDelivery(MATCH_ID, { outcome: 'ONE' });
    const seq2 = await scoring.playNextDelivery(MATCH_ID, { outcome: 'TWO' });
    const seq3 = await scoring.playNextDelivery(MATCH_ID, { outcome: 'THREE' });
    const wide = await scoring.playNextDelivery(MATCH_ID, { outcome: 'WIDE' });
    const noBall = await scoring.playNextDelivery(MATCH_ID, { outcome: 'NO_BALL' });
    const four = await scoring.playNextDelivery(MATCH_ID, { outcome: 'FOUR' });
    const six = await scoring.playNextDelivery(MATCH_ID, { outcome: 'SIX' });

    expect(seq0.ball.eventCode).toBe('0');
    expect(seq1.ball.eventCode).toBe('1');
    expect(seq2.ball.eventCode).toBe('2');
    expect(seq3.ball.eventCode).toBe('3');
    expect(wide.ball.isLegal).toBe(false);
    expect(noBall.ball.isLegal).toBe(false);
    expect(four.ball.eventCode).toBe('4');
    expect(six.ball.eventCode).toBe('6');

    expect(six.overCompleted).toBe(true);
    expect(six.scorecard.legalBalls).toBe(6);
    expect(six.scorecard.overs).toBe('1.0');
    expect(six.scorecard.runs).toBe(0 + 1 + 2 + 3 + 1 + 1 + 4 + 6);
    expect(six.scorecard.extras).toBe(2);
    expect(six.scorecard.runRate).toBe(18);
    expect(six.seq).toBe(8);

    // Bowler should rotate after completing over 1
    const afterOver = await prisma.match.findUnique({ where: { id: MATCH_ID } });
    expect(afterOver?.currentOver).toBe(2);
    expect(afterOver?.currentLegalBall).toBe(0);
    expect(afterOver?.currentBowlerId).not.toBe(`${MATCH_ID}-bet-11`);
  });

  it('completes both innings and loops demo match forever preserving global seq', async () => {
    // 1-over demo match: play 6 legal fours in innings 1 -> 24/0 -> INNINGS_BREAK
    let lastInn1 = await scoring.playNextDelivery(DEMO_LOOP_MATCH_ID, { outcome: 'FOUR' });
    for (let i = 0; i < 5; i += 1) {
      lastInn1 = await scoring.playNextDelivery(DEMO_LOOP_MATCH_ID, { outcome: 'FOUR' });
    }
    expect(lastInn1.inningsCompleted).toBe(true);
    expect(lastInn1.matchStatus).toBe('INNINGS_BREAK');
    expect(lastInn1.scorecard.runs).toBe(24);
    expect(lastInn1.seq).toBe(6);

    // Next delivery transitions automatically into innings 2 chasing 25
    const inn2b1 = await scoring.playNextDelivery(DEMO_LOOP_MATCH_ID, { outcome: 'SIX' });
    expect(inn2b1.ball.innings).toBe(2);
    expect(inn2b1.scorecard.battingTeam).toBe('BET');
    expect(inn2b1.scorecard.targetRuns).toBe(25);
    expect(inn2b1.seq).toBe(7);

    // Four more sixes -> 30/0 -> target chased -> COMPLETED
    for (let i = 0; i < 3; i += 1) {
      await scoring.playNextDelivery(DEMO_LOOP_MATCH_ID, { outcome: 'SIX' });
    }
    const chased = await scoring.playNextDelivery(DEMO_LOOP_MATCH_ID, { outcome: 'SIX' });
    expect(chased.inningsCompleted).toBe(true);
    expect(chased.matchStatus).toBe('COMPLETED');
    expect(chased.scorecard.runs).toBe(30);
    expect(chased.seq).toBe(11);

    // Next delivery rolls demo into cycle 2 while keeping seq strictly increasing (12!)
    const cycle2Ball1 = await scoring.playNextDelivery(DEMO_LOOP_MATCH_ID, { outcome: 'ONE' });
    expect(cycle2Ball1.resetOccurred).toBe(true);
    expect(cycle2Ball1.cycle).toBe(2);
    expect(cycle2Ball1.seq).toBe(12);
    expect(cycle2Ball1.scorecard.battingTeam).toBe('ALP');
    expect(cycle2Ball1.scorecard.runs).toBe(1);
    expect(cycle2Ball1.scorecard.overs).toBe('0.1');
  });

  it('prevents two instances from holding the simulator leader lock simultaneously', async () => {
    const lockA = createRedisLock(redisA, LOCK_KEY, 5000);
    const lockB = createRedisLock(redisB, LOCK_KEY, 5000);

    expect(await lockA.acquire()).toBe(true);
    expect(await lockB.acquire()).toBe(false);
    expect(await lockA.renew()).toBe(true);
    expect(await lockB.renew()).toBe(false);

    // Releasing A allows B to take over cleanly
    expect(await lockA.release()).toBe(true);
    expect(await lockB.acquire()).toBe(true);
    expect(await lockB.release()).toBe(true);
  });

  it('enforces admin-only POST /api/matches/:id/simulate contract', async () => {
    const unauth = await app.inject({
      method: 'POST',
      url: `/api/matches/${DEMO_LOOP_MATCH_ID}/simulate`,
      payload: { action: 'step' },
    });
    expect(unauth.statusCode).toBe(401);

    const fanRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${DEMO_LOOP_MATCH_ID}/simulate`,
      headers: { authorization: `Bearer ${fanToken}` },
      payload: { action: 'step' },
    });
    expect(fanRes.statusCode).toBe(403);

    const missing = await app.inject({
      method: 'POST',
      url: '/api/matches/does-not-exist/simulate',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'step' },
    });
    expect(missing.statusCode).toBe(404);

    const stepRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${DEMO_LOOP_MATCH_ID}/simulate`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'step', outcome: 'WICKET' },
    });
    expect(stepRes.statusCode).toBe(200);
    expect(stepRes.json().ball.isWicket).toBe(true);
    expect(stepRes.json().seq).toBe(13);

    const pauseRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${DEMO_LOOP_MATCH_ID}/simulate`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'pause' },
    });
    expect(pauseRes.statusCode).toBe(200);
    expect(pauseRes.json().enabled).toBe(false);

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${DEMO_LOOP_MATCH_ID}/simulate`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'start', intervalMs: 2000 },
    });
    expect(startRes.statusCode).toBe(200);
    expect(startRes.json().enabled).toBe(true);
    expect(startRes.json().intervalMs).toBe(2000);

    const resetRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${DEMO_LOOP_MATCH_ID}/simulate`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'reset' },
    });
    expect(resetRes.statusCode).toBe(200);
    expect(resetRes.json().cycle).toBe(3);
    expect(resetRes.json().seq).toBe(13);
  });
});
