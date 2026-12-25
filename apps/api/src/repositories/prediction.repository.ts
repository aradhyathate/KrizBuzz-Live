import type { Prediction, PredictionBucket, PrismaClient } from '@prisma/client';

export interface CreatePredictionInput {
  matchId: string;
  cycle: number;
  userId: string;
  inningsNumber: number;
  over: number;
  bucket: PredictionBucket;
}

export function createPredictionRepository(prisma: PrismaClient) {
  return {
    create(input: CreatePredictionInput): Promise<Prediction> {
      return prisma.prediction.create({
        data: {
          matchId: input.matchId,
          cycle: input.cycle,
          userId: input.userId,
          inningsNumber: input.inningsNumber,
          over: input.over,
          bucket: input.bucket,
          status: 'OPEN',
        },
      });
    },

    findForUserInCycle(matchId: string, cycle: number, userId: string) {
      return prisma.prediction.findMany({
        where: { matchId, cycle, userId },
        orderBy: [{ inningsNumber: 'asc' }, { over: 'asc' }],
      });
    },

    lockOver(matchId: string, cycle: number, inningsNumber: number, over: number) {
      return prisma.prediction.updateMany({
        where: {
          matchId,
          cycle,
          inningsNumber,
          over,
          status: 'OPEN',
        },
        data: { status: 'LOCKED' },
      });
    },

    getLeaderboard(matchId: string, cycle: number, limit = 50) {
      return prisma.leaderboardEntry.findMany({
        where: { matchId, cycle },
        orderBy: [
          { totalPoints: 'desc' },
          { exactHits: 'desc' },
          { adjacentHits: 'desc' },
          { updatedAt: 'asc' },
        ],
        take: limit,
        include: {
          user: { select: { id: true, name: true } },
        },
      });
    },
  };
}
