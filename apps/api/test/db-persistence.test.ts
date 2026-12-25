import { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeRunRate, formatOvers } from '../src/domain/cricket.js';
import { createRepositories } from '../src/repositories/index.js';

const prisma = new PrismaClient();
const repos = createRepositories(prisma);

const TEST_MATCH_ID = `test-phase2-${Date.now()}`;
const TEST_USER_ID = `user-phase2-${Date.now()}`;
const TEST_USER_EMAIL = `${TEST_USER_ID}@krikbuzz.local`;
const STRIKER_ID = `${TEST_MATCH_ID}-bat1`;
const NON_STRIKER_ID = `${TEST_MATCH_ID}-bat2`;
const BOWLER_ID = `${TEST_MATCH_ID}-bowl1`;

describe('Phase 2 database persistence, constraints & transactions', () => {
  beforeAll(async () => {
    await prisma.user.create({
      data: {
        id: TEST_USER_ID,
        email: TEST_USER_EMAIL,
        passwordHash: 'test-hash-not-real',
        name: 'Persistence Test Fan',
        role: 'FAN',
      },
    });

    await prisma.match.create({
      data: {
        id: TEST_MATCH_ID,
        title: 'Test Match',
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
          id: STRIKER_ID,
          matchId: TEST_MATCH_ID,
          name: 'Striker One',
          shortName: 'S. One',
          team: 'ALP',
          role: 'BATTER',
          battingOrder: 1,
        },
        {
          id: NON_STRIKER_ID,
          matchId: TEST_MATCH_ID,
          name: 'Striker Two',
          shortName: 'S. Two',
          team: 'ALP',
          role: 'BATTER',
          battingOrder: 2,
        },
        {
          id: BOWLER_ID,
          matchId: TEST_MATCH_ID,
          name: 'Bowler One',
          shortName: 'B. One',
          team: 'BET',
          role: 'BOWLER',
          battingOrder: 1,
        },
      ],
    });
  });

  afterAll(async () => {
    await prisma.match.deleteMany({ where: { id: TEST_MATCH_ID } });
    await prisma.user.deleteMany({ where: { id: TEST_USER_ID } });
    await prisma.$disconnect();
  });

  it('allocates strictly gapless monotonic seq under 10 concurrent ball commits', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        repos.balls.commitBallWithSeq({
          matchId: TEST_MATCH_ID,
          strikerId: STRIKER_ID,
          nonStrikerId: NON_STRIKER_ID,
          bowlerId: BOWLER_ID,
          runsBat: 1,
          extraType: 'NONE',
        }),
      ),
    );

    const seqs = results.map((r) => r.seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const innings = await repos.matches.getActiveInnings(TEST_MATCH_ID, 1, 1);
    expect(innings?.runs).toBe(10);
    expect(innings?.legalBalls).toBe(10);
    expect(formatOvers(innings?.legalBalls ?? 0)).toBe('1.4');
    expect(computeRunRate(innings?.runs ?? 0, innings?.legalBalls ?? 0)).toBe(6);
  });

  it('tracks WIDE and NO_BALL without advancing legalBalls or overs', async () => {
    const before = await repos.matches.getActiveInnings(TEST_MATCH_ID, 1, 1);
    const legalBefore = before?.legalBalls ?? 0;

    await repos.balls.commitBallWithSeq({
      matchId: TEST_MATCH_ID,
      strikerId: STRIKER_ID,
      nonStrikerId: NON_STRIKER_ID,
      bowlerId: BOWLER_ID,
      extraType: 'WIDE',
      runsExtras: 1,
    });

    await repos.balls.commitBallWithSeq({
      matchId: TEST_MATCH_ID,
      strikerId: STRIKER_ID,
      nonStrikerId: NON_STRIKER_ID,
      bowlerId: BOWLER_ID,
      extraType: 'NO_BALL',
      runsBat: 4,
      runsExtras: 1,
    });

    const after = await repos.matches.getActiveInnings(TEST_MATCH_ID, 1, 1);
    expect(after?.legalBalls).toBe(legalBefore);
    expect(after?.wides).toBe(1);
    expect(after?.noBalls).toBe(1);
    expect(after?.extras).toBe(2);
    expect(after?.runs).toBe((before?.runs ?? 0) + 6);
  });

  it('enforces unique (matchId, seq) constraint at database level', async () => {
    await expect(
      prisma.ball.create({
        data: {
          matchId: TEST_MATCH_ID,
          cycle: 1,
          seq: 1, // duplicate
          inningsNumber: 1,
          over: 1,
          ballInOver: 1,
          deliveryIndex: 1,
          strikerId: STRIKER_ID,
          nonStrikerId: NON_STRIKER_ID,
          bowlerId: BOWLER_ID,
          eventCode: '0',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('returns strictly ordered replay balls after seq', async () => {
    const replayed = await repos.balls.getBallsSince(TEST_MATCH_ID, 8, 50);
    expect(replayed.map((b) => b.seq)).toEqual([9, 10, 11, 12]);
    expect(replayed[0]?.commentary).not.toBeNull();
  });

  it('persists BallCommentary and keeps Ball synced inside transaction', async () => {
    const saved = await repos.commentaries.saveResult({
      matchId: TEST_MATCH_ID,
      seq: 12,
      text: 'No ball hammered through cover for four!',
      source: 'FALLBACK',
      status: 'READY',
      latencyMs: 12,
    });
    expect(saved.status).toBe('READY');
    expect(saved.attempts).toBe(1);

    const ball = await prisma.ball.findUnique({
      where: { matchId_seq: { matchId: TEST_MATCH_ID, seq: 12 } },
    });
    expect(ball?.commentaryText).toBe('No ball hammered through cover for four!');
    expect(ball?.commentaryStatus).toBe('READY');
  });

  it('enforces unique prediction per (matchId, cycle, innings, over, userId)', async () => {
    await repos.predictions.create({
      matchId: TEST_MATCH_ID,
      cycle: 1,
      userId: TEST_USER_ID,
      inningsNumber: 1,
      over: 2,
      bucket: 'SIX_TO_TEN',
    });

    await expect(
      repos.predictions.create({
        matchId: TEST_MATCH_ID,
        cycle: 1,
        userId: TEST_USER_ID,
        inningsNumber: 1,
        over: 2,
        bucket: 'ELEVEN_PLUS',
      }),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  });

  it('persists InningsSummary, ChatMessage, LeaderboardEntry, and PushSubscription', async () => {
    const summary = await repos.summaries.upsert({
      matchId: TEST_MATCH_ID,
      cycle: 1,
      inningsNumber: 1,
      summaryText: 'Alpha paced the innings cleanly.',
      highlights: ['Highlight 1', 'Highlight 2', 'Highlight 3'],
      statsSnapshot: { runs: 16, legalBalls: 10 },
      provider: 'FALLBACK',
    });
    expect(summary.inningsNumber).toBe(1);

    const chat = await repos.chat.create({
      matchId: TEST_MATCH_ID,
      userId: TEST_USER_ID,
      text: 'Great batting!',
    });
    expect(chat.status).toBe('PUBLISHED');

    const recent = await repos.chat.getRecent(TEST_MATCH_ID, 10);
    expect(recent[0]?.text).toBe('Great batting!');

    await prisma.leaderboardEntry.create({
      data: {
        matchId: TEST_MATCH_ID,
        cycle: 1,
        userId: TEST_USER_ID,
        totalPoints: 13,
        exactHits: 1,
        adjacentHits: 1,
        totalPredictions: 2,
      },
    });
    const board = await repos.predictions.getLeaderboard(TEST_MATCH_ID, 1, 10);
    expect(board[0]?.totalPoints).toBe(13);

    const endpoint = `https://push.example.local/${TEST_MATCH_ID}`;
    const sub = await repos.pushSubscriptions.upsert({
      userId: TEST_USER_ID,
      endpoint,
      p256dh: 'test-p256dh',
      auth: 'test-auth',
      matchId: TEST_MATCH_ID,
    });
    expect(sub.endpoint).toBe(endpoint);
  });

  it('keeps seq monotonically increasing when advancing match cycle', async () => {
    const beforeMatch = await repos.matches.findById(TEST_MATCH_ID);
    const seqBefore = beforeMatch?.currentSeq ?? 0;

    const { match: cycled } = await repos.matches.advanceCycle(TEST_MATCH_ID);
    expect(cycled.currentCycle).toBe(2);
    expect(cycled.currentSeq).toBe(seqBefore);

    const nextBall = await repos.balls.commitBallWithSeq({
      matchId: TEST_MATCH_ID,
      strikerId: STRIKER_ID,
      nonStrikerId: NON_STRIKER_ID,
      bowlerId: BOWLER_ID,
      runsBat: 2,
      extraType: 'NONE',
    });
    expect(nextBall.cycle).toBe(2);
    expect(nextBall.seq).toBe(seqBefore + 1);
  });
});
