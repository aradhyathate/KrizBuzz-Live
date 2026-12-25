import type {
  LeaderboardEntryDto,
  LeaderboardResponse,
  PredictionBucket as WireBucket,
  PredictionDto,
  SubmitPredictionRequest,
} from '@krikbuzz/contracts';
import type { Prediction, PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import {
  classifyRunsBucket,
  fromPrismaBucket,
  scorePrediction,
  toPrismaBucket,
} from '../domain/predictions.js';
import { AppError } from '../lib/errors.js';
import type { LockedMatchRow } from '../repositories/match.repository.js';
import { createPredictionRepository } from '../repositories/prediction.repository.js';
import { publishMatchEvent } from './match-events.publisher.js';

export function toPredictionDto(prediction: Prediction): PredictionDto {
  return {
    id: prediction.id,
    matchId: prediction.matchId,
    cycle: prediction.cycle,
    innings: prediction.inningsNumber === 2 ? 2 : 1,
    over: prediction.over,
    bucket: fromPrismaBucket(prediction.bucket),
    status: prediction.status,
    points: prediction.points,
    actualRuns: prediction.actualRuns,
    actualBucket: prediction.actualBucket ? fromPrismaBucket(prediction.actualBucket) : null,
    createdAt: prediction.createdAt.toISOString(),
  };
}

export interface ScoreOverResult {
  scoredCount: number;
  actualRuns: number;
  actualBucket: WireBucket;
  leaderboard: LeaderboardEntryDto[];
}

export function createPredictionService(prisma: PrismaClient) {
  const predictionRepo = createPredictionRepository(prisma);

  async function submitPrediction(params: {
    matchId: string;
    userId: string;
    input: SubmitPredictionRequest;
  }): Promise<PredictionDto> {
    const { matchId, userId, input } = params;

    try {
      const created = await prisma.$transaction(async (tx) => {
        // Lock match row so prediction locking check is serialized with ball commits
        const rows = await tx.$queryRaw<LockedMatchRow[]>`
          SELECT id, "currentCycle", "currentSeq", "currentInnings", "currentOver",
                 "currentLegalBall", "oversPerInnings", "battingTeam", "bowlingTeam",
                 "teamA", "teamB", "shortA", "shortB"
          FROM "Match"
          WHERE id = ${matchId}
          FOR UPDATE
        `;
        const match = rows[0];
        if (!match) {
          throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
        }

        const matchMeta = await tx.match.findUnique({
          where: { id: matchId },
          select: { status: true },
        });
        if (matchMeta?.status === 'COMPLETED') {
          throw new AppError(409, 'PREDICTION_LOCKED', 'Match is already completed.');
        }

        if (input.over < 1 || input.over > match.oversPerInnings) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            `Over must be between 1 and ${match.oversPerInnings}.`,
          );
        }

        if (input.innings < match.currentInnings) {
          throw new AppError(
            409,
            'PREDICTION_LOCKED',
            `Innings ${input.innings} has already finished.`,
          );
        }

        // Check if target over has already started (any delivery recorded for it)
        const existingBall = await tx.ball.findFirst({
          where: {
            matchId,
            cycle: match.currentCycle,
            inningsNumber: input.innings,
            over: input.over,
          },
          select: { id: true },
        });

        if (existingBall) {
          throw new AppError(
            409,
            'PREDICTION_LOCKED',
            `Predictions for innings ${input.innings}, over ${input.over} are locked because the over has started.`,
          );
        }

        return tx.prediction.create({
          data: {
            matchId,
            cycle: match.currentCycle,
            userId,
            inningsNumber: input.innings,
            over: input.over,
            bucket: toPrismaBucket(input.bucket),
            status: 'OPEN',
          },
        });
      });

      return toPredictionDto(created);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError(
          409,
          'DUPLICATE_PREDICTION',
          'You have already submitted a prediction for this over.',
        );
      }
      throw error;
    }
  }

  async function getLeaderboard(matchId: string, limit = 50): Promise<LeaderboardResponse> {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, currentCycle: true },
    });
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }

    const entries = await predictionRepo.getLeaderboard(matchId, match.currentCycle, limit);
    const leaderboard: LeaderboardEntryDto[] = entries.map((entry, idx) => ({
      rank: idx + 1,
      userId: entry.userId,
      name: entry.user.name,
      points: entry.totalPoints,
      exactHits: entry.exactHits,
      adjacentHits: entry.adjacentHits,
      totalPredictions: entry.totalPredictions,
      currentStreak: entry.currentStreak,
    }));

    return {
      matchId: match.id,
      cycle: match.currentCycle,
      leaderboard,
    };
  }

  async function getUserPredictions(matchId: string, userId: string): Promise<PredictionDto[]> {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true, currentCycle: true },
    });
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }
    const rows = await predictionRepo.findForUserInCycle(matchId, match.currentCycle, userId);
    return rows.map(toPredictionDto);
  }

  /**
   * Idempotently scores all unscored predictions for a completed or partial final over
   * inside one PostgreSQL transaction using row-level locking (FOR UPDATE).
   */
  async function scoreOverPredictions(params: {
    matchId: string;
    cycle: number;
    inningsNumber: number;
    over: number;
  }): Promise<ScoreOverResult> {
    const { matchId, cycle, inningsNumber, over } = params;

    const txResult = await prisma.$transaction(async (tx) => {
      const agg = await tx.ball.aggregate({
        where: { matchId, cycle, inningsNumber, over },
        _sum: { runsTotal: true },
        _count: { id: true },
      });

      const actualRuns = agg._sum.runsTotal ?? 0;
      const actualBucket = classifyRunsBucket(actualRuns);

      if ((agg._count.id ?? 0) === 0) {
        return { scoredCount: 0, actualRuns, actualBucket };
      }

      // Lock strictly unscored rows so concurrent retries never double-score
      const unscored = await tx.$queryRaw<
        Array<{ id: string; userId: string; bucket: 'ZERO_TO_FIVE' | 'SIX_TO_TEN' | 'ELEVEN_PLUS' }>
      >`
        SELECT id, "userId", bucket
        FROM "Prediction"
        WHERE "matchId" = ${matchId}
          AND "cycle" = ${cycle}
          AND "inningsNumber" = ${inningsNumber}
          AND "over" = ${over}
          AND "status" != 'SCORED'
        FOR UPDATE
      `;

      if (unscored.length === 0) {
        return { scoredCount: 0, actualRuns, actualBucket };
      }

      const actualPrismaBucket = toPrismaBucket(actualBucket);
      const now = new Date();

      for (const pred of unscored) {
        const scored = scorePrediction(fromPrismaBucket(pred.bucket), actualRuns);

        await tx.prediction.update({
          where: { id: pred.id },
          data: {
            status: 'SCORED',
            points: scored.points,
            actualRuns,
            actualBucket: actualPrismaBucket,
            scoredAt: now,
          },
        });

        const existingLb = await tx.leaderboardEntry.findUnique({
          where: {
            matchId_cycle_userId: {
              matchId,
              cycle,
              userId: pred.userId,
            },
          },
        });

        const nextStreak = scored.points > 0 ? (existingLb?.currentStreak ?? 0) + 1 : 0;

        await tx.leaderboardEntry.upsert({
          where: {
            matchId_cycle_userId: {
              matchId,
              cycle,
              userId: pred.userId,
            },
          },
          update: {
            totalPoints: { increment: scored.points },
            exactHits: { increment: scored.isExact ? 1 : 0 },
            adjacentHits: { increment: scored.isAdjacent ? 1 : 0 },
            totalPredictions: { increment: 1 },
            currentStreak: nextStreak,
          },
          create: {
            matchId,
            cycle,
            userId: pred.userId,
            totalPoints: scored.points,
            exactHits: scored.isExact ? 1 : 0,
            adjacentHits: scored.isAdjacent ? 1 : 0,
            totalPredictions: 1,
            currentStreak: nextStreak,
          },
        });
      }

      return { scoredCount: unscored.length, actualRuns, actualBucket };
    });

    if (txResult.scoredCount === 0) {
      return {
        scoredCount: 0,
        actualRuns: txResult.actualRuns,
        actualBucket: txResult.actualBucket,
        leaderboard: [],
      };
    }

    const updatedBoard = await getLeaderboard(matchId, 50);
    return {
      scoredCount: txResult.scoredCount,
      actualRuns: txResult.actualRuns,
      actualBucket: txResult.actualBucket,
      leaderboard: updatedBoard.leaderboard,
    };
  }

  async function scoreAndBroadcastOver(params: {
    matchId: string;
    cycle: number;
    inningsNumber: number;
    over: number;
  }): Promise<ScoreOverResult> {
    const result = await scoreOverPredictions(params);
    if (result.scoredCount > 0) {
      await publishMatchEvent(params.matchId, {
        type: 'prediction_update',
        matchId: params.matchId,
        cycle: params.cycle,
        innings: params.inningsNumber === 2 ? 2 : 1,
        over: params.over,
        status: 'SCORED',
        actualRuns: result.actualRuns,
        actualBucket: result.actualBucket,
      });
      await publishMatchEvent(params.matchId, {
        type: 'leaderboard',
        matchId: params.matchId,
        cycle: params.cycle,
        leaderboard: result.leaderboard,
      });
    }
    return result;
  }

  return {
    submitPrediction,
    getLeaderboard,
    getUserPredictions,
    scoreOverPredictions,
    scoreAndBroadcastOver,
  };
}
