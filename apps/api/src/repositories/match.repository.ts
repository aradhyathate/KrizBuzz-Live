import type { Innings, Match, PrismaClient } from '@prisma/client';

export interface LockedMatchRow {
  id: string;
  currentCycle: number;
  currentSeq: number;
  currentInnings: number;
  currentOver: number;
  currentLegalBall: number;
  oversPerInnings: number;
  battingTeam: string | null;
  bowlingTeam: string | null;
  teamA: string;
  teamB: string;
  shortA: string;
  shortB: string;
}

export function createMatchRepository(prisma: PrismaClient) {
  return {
    findById(id: string) {
      return prisma.match.findUnique({
        where: { id },
        include: {
          simulatorState: true,
        },
      });
    },

    listAll() {
      return prisma.match.findMany({
        orderBy: [{ isDemo: 'desc' }, { createdAt: 'asc' }],
        include: {
          innings: {
            orderBy: [{ cycle: 'desc' }, { inningsNumber: 'desc' }],
            take: 2,
          },
        },
      });
    },

    getActiveInnings(
      matchId: string,
      cycle: number,
      inningsNumber: number,
    ): Promise<Innings | null> {
      return prisma.innings.findUnique({
        where: {
          matchId_cycle_inningsNumber: { matchId, cycle, inningsNumber },
        },
      });
    },

    /**
     * Starts a new cycle for a looping demo match while preserving monotonic Match.currentSeq.
     */
    async advanceCycle(matchId: string): Promise<{ match: Match; innings: Innings }> {
      return prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<LockedMatchRow[]>`
          SELECT id, "currentCycle", "currentSeq", "currentInnings", "currentOver",
                 "currentLegalBall", "oversPerInnings", "battingTeam", "bowlingTeam",
                 "teamA", "teamB", "shortA", "shortB"
          FROM "Match"
          WHERE id = ${matchId}
          FOR UPDATE
        `;
        const locked = rows[0];
        if (!locked) {
          throw new Error(`Match not found: ${matchId}`);
        }

        const newCycle = locked.currentCycle + 1;
        const battingTeam = locked.shortA;
        const bowlingTeam = locked.shortB;

        const players = await tx.player.findMany({
          where: { matchId },
          orderBy: { battingOrder: 'asc' },
        });
        const batTeamPlayers = players.filter((p) => p.team === battingTeam);
        const bowlTeamPlayers = players.filter((p) => p.team === bowlingTeam);
        const bowlers = bowlTeamPlayers.filter(
          (p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER',
        );
        const openingBowler = bowlers[bowlers.length - 1] ?? bowlTeamPlayers[0] ?? null;

        const match = await tx.match.update({
          where: { id: matchId },
          data: {
            currentCycle: newCycle,
            currentInnings: 1,
            currentOver: 1,
            currentLegalBall: 0,
            battingTeam,
            bowlingTeam,
            strikerId: batTeamPlayers[0]?.id ?? null,
            nonStrikerId: batTeamPlayers[1]?.id ?? null,
            currentBowlerId: openingBowler?.id ?? null,
            status: 'LIVE',
          },
        });

        const innings = await tx.innings.create({
          data: {
            matchId,
            cycle: newCycle,
            inningsNumber: 1,
            battingTeam,
            bowlingTeam,
            status: 'IN_PROGRESS',
          },
        });

        return { match, innings };
      });
    },

    /**
     * Transitions a match cleanly from innings 1 (INNINGS_BREAK) into innings 2.
     */
    async startSecondInnings(matchId: string): Promise<{ match: Match; innings: Innings }> {
      return prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<LockedMatchRow[]>`
          SELECT id, "currentCycle", "currentSeq", "currentInnings", "currentOver",
                 "currentLegalBall", "oversPerInnings", "battingTeam", "bowlingTeam",
                 "teamA", "teamB", "shortA", "shortB"
          FROM "Match"
          WHERE id = ${matchId}
          FOR UPDATE
        `;
        const locked = rows[0];
        if (!locked) {
          throw new Error(`Match not found: ${matchId}`);
        }

        const firstInnings = await tx.innings.findUnique({
          where: {
            matchId_cycle_inningsNumber: {
              matchId,
              cycle: locked.currentCycle,
              inningsNumber: 1,
            },
          },
        });

        const targetRuns = (firstInnings?.runs ?? 0) + 1;
        const battingTeam = locked.shortB;
        const bowlingTeam = locked.shortA;

        const players = await tx.player.findMany({
          where: { matchId },
          orderBy: { battingOrder: 'asc' },
        });
        const batTeamPlayers = players.filter((p) => p.team === battingTeam);
        const bowlTeamPlayers = players.filter((p) => p.team === bowlingTeam);
        const bowlers = bowlTeamPlayers.filter(
          (p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER',
        );
        const openingBowler = bowlers[bowlers.length - 1] ?? bowlTeamPlayers[0] ?? null;

        const innings = await tx.innings.upsert({
          where: {
            matchId_cycle_inningsNumber: {
              matchId,
              cycle: locked.currentCycle,
              inningsNumber: 2,
            },
          },
          update: {
            targetRuns,
          },
          create: {
            matchId,
            cycle: locked.currentCycle,
            inningsNumber: 2,
            battingTeam,
            bowlingTeam,
            targetRuns,
            status: 'IN_PROGRESS',
          },
        });

        const match = await tx.match.update({
          where: { id: matchId },
          data: {
            currentInnings: 2,
            currentOver: 1,
            currentLegalBall: 0,
            battingTeam,
            bowlingTeam,
            strikerId: batTeamPlayers[0]?.id ?? null,
            nonStrikerId: batTeamPlayers[1]?.id ?? null,
            currentBowlerId: openingBowler?.id ?? null,
            status: 'LIVE',
          },
        });

        return { match, innings };
      });
    },
  };
}
