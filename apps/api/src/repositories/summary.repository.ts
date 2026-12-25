import type { InningsSummary, Prisma, PrismaClient } from '@prisma/client';

export interface SaveInningsSummaryInput {
  matchId: string;
  cycle: number;
  inningsNumber: number;
  summaryText: string;
  highlights: [string, string, string];
  statsSnapshot: Prisma.InputJsonValue;
  provider: string;
}

export function createSummaryRepository(prisma: PrismaClient) {
  return {
    upsert(input: SaveInningsSummaryInput): Promise<InningsSummary> {
      return prisma.inningsSummary.upsert({
        where: {
          matchId_cycle_inningsNumber: {
            matchId: input.matchId,
            cycle: input.cycle,
            inningsNumber: input.inningsNumber,
          },
        },
        update: {
          summaryText: input.summaryText,
          highlights: input.highlights,
          statsSnapshot: input.statsSnapshot,
          provider: input.provider,
        },
        create: {
          matchId: input.matchId,
          cycle: input.cycle,
          inningsNumber: input.inningsNumber,
          summaryText: input.summaryText,
          highlights: input.highlights,
          statsSnapshot: input.statsSnapshot,
          provider: input.provider,
        },
      });
    },

    listByMatch(matchId: string, cycle?: number): Promise<InningsSummary[]> {
      return prisma.inningsSummary.findMany({
        where: {
          matchId,
          ...(cycle !== undefined ? { cycle } : {}),
        },
        orderBy: [{ cycle: 'desc' }, { inningsNumber: 'asc' }],
      });
    },
  };
}
