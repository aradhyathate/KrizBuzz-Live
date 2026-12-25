import type {
  Ball,
  BallCommentary,
  ExtraType,
  Innings,
  PrismaClient,
  WicketType,
} from '@prisma/client';
import { computeEventCode, isBowlerWicket, isLegalDelivery } from '../domain/cricket.js';
import type { LockedMatchRow } from './match.repository.js';

export interface CommitBallInput {
  matchId: string;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsBat?: number;
  runsExtras?: number;
  extraType?: ExtraType;
  isWicket?: boolean;
  wicketType?: WicketType | null;
  dismissedPlayerId?: string | null;
  nextStrikerId?: string | null;
  nextNonStrikerId?: string | null;
  nextBowlerId?: string | null;
}

export interface CommitBallResult {
  ball: Ball;
  commentary: BallCommentary;
  innings: Innings;
  seq: number;
  cycle: number;
  overCompleted: boolean;
  inningsCompleted: boolean;
}

export function createBallRepository(prisma: PrismaClient) {
  return {
    /**
     * Atomically allocates the next monotonic seq for a match inside a single
     * PostgreSQL transaction guarded by SELECT ... FOR UPDATE on the Match row.
     */
    async commitBallWithSeq(input: CommitBallInput): Promise<CommitBallResult> {
      const extraType: ExtraType = input.extraType ?? 'NONE';
      const isLegal = isLegalDelivery(extraType);
      const runsBat = input.runsBat ?? 0;
      const runsExtras = input.runsExtras ?? 0;
      const runsTotal = runsBat + runsExtras;
      const isWicket = input.isWicket ?? false;
      const wicketType = isWicket ? (input.wicketType ?? 'CAUGHT') : null;
      const dismissedPlayerId = isWicket ? (input.dismissedPlayerId ?? input.strikerId) : null;

      return prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<LockedMatchRow[]>`
          SELECT id, "currentCycle", "currentSeq", "currentInnings", "currentOver",
                 "currentLegalBall", "oversPerInnings", "battingTeam", "bowlingTeam",
                 "teamA", "teamB", "shortA", "shortB"
          FROM "Match"
          WHERE id = ${input.matchId}
          FOR UPDATE
        `;
        const locked = rows[0];
        if (!locked) {
          throw new Error(`Match not found: ${input.matchId}`);
        }

        const seq = locked.currentSeq + 1;
        const cycle = locked.currentCycle;
        const inningsNumber = locked.currentInnings;
        const over = locked.currentOver;

        const existingDeliveriesInOver = await tx.ball.count({
          where: { matchId: input.matchId, cycle, inningsNumber, over },
        });
        const deliveryIndex = existingDeliveriesInOver + 1;

        // Lock any OPEN predictions for this over atomically when its first delivery arrives
        if (deliveryIndex === 1) {
          await tx.prediction.updateMany({
            where: {
              matchId: input.matchId,
              cycle,
              inningsNumber,
              over,
              status: 'OPEN',
            },
            data: { status: 'LOCKED' },
          });
        }

        const legalBallInOver = isLegal ? locked.currentLegalBall + 1 : locked.currentLegalBall;
        const overCompleted = isLegal && legalBallInOver === 6;

        const eventCode = computeEventCode({
          extraType,
          runsBat,
          runsExtras,
          isWicket,
        });

        const inningsExisting = await tx.innings.upsert({
          where: {
            matchId_cycle_inningsNumber: {
              matchId: input.matchId,
              cycle,
              inningsNumber,
            },
          },
          update: {},
          create: {
            matchId: input.matchId,
            cycle,
            inningsNumber,
            battingTeam: locked.battingTeam ?? locked.shortA,
            bowlingTeam: locked.bowlingTeam ?? locked.shortB,
            status: 'IN_PROGRESS',
          },
        });

        const newLegalBalls = inningsExisting.legalBalls + (isLegal ? 1 : 0);
        const newRuns = inningsExisting.runs + runsTotal;
        const newWickets = inningsExisting.wickets + (isWicket ? 1 : 0);

        const maxLegalBalls = locked.oversPerInnings * 6;
        const targetReached =
          inningsNumber === 2 &&
          inningsExisting.targetRuns !== null &&
          newRuns >= inningsExisting.targetRuns;
        const inningsCompleted =
          newWickets >= 10 || newLegalBalls >= maxLegalBalls || targetReached;

        const ball = await tx.ball.create({
          data: {
            matchId: input.matchId,
            cycle,
            seq,
            inningsNumber,
            over,
            ballInOver: legalBallInOver,
            deliveryIndex,
            strikerId: input.strikerId,
            nonStrikerId: input.nonStrikerId,
            bowlerId: input.bowlerId,
            runsBat,
            runsExtras,
            runsTotal,
            extraType,
            isLegal,
            isWicket,
            wicketType,
            dismissedPlayerId,
            eventCode,
            commentaryStatus: 'PENDING',
          },
        });

        const commentary = await tx.ballCommentary.create({
          data: {
            ballId: ball.id,
            matchId: input.matchId,
            seq,
            status: 'PENDING',
          },
        });

        const innings = await tx.innings.update({
          where: { id: inningsExisting.id },
          data: {
            runs: newRuns,
            wickets: newWickets,
            legalBalls: newLegalBalls,
            extras: { increment: runsExtras },
            wides: { increment: extraType === 'WIDE' ? runsExtras : 0 },
            noBalls: { increment: extraType === 'NO_BALL' ? 1 : 0 },
            byes: { increment: extraType === 'BYE' ? runsExtras : 0 },
            legByes: { increment: extraType === 'LEG_BYE' ? runsExtras : 0 },
            status: inningsCompleted ? 'COMPLETED' : 'IN_PROGRESS',
            endedAt: inningsCompleted ? new Date() : null,
          },
        });

        // Update striker stats
        const batterFacedBall = extraType !== 'WIDE';
        await tx.playerInningsStats.upsert({
          where: {
            matchId_cycle_inningsNumber_playerId: {
              matchId: input.matchId,
              cycle,
              inningsNumber,
              playerId: input.strikerId,
            },
          },
          update: {
            runs: { increment: runsBat },
            ballsFaced: { increment: batterFacedBall ? 1 : 0 },
            fours: { increment: runsBat === 4 ? 1 : 0 },
            sixes: { increment: runsBat === 6 ? 1 : 0 },
            ...(dismissedPlayerId === input.strikerId
              ? { isOut: true, dismissalText: wicketType ?? 'OUT' }
              : {}),
          },
          create: {
            matchId: input.matchId,
            cycle,
            inningsNumber,
            playerId: input.strikerId,
            runs: runsBat,
            ballsFaced: batterFacedBall ? 1 : 0,
            fours: runsBat === 4 ? 1 : 0,
            sixes: runsBat === 6 ? 1 : 0,
            isOut: dismissedPlayerId === input.strikerId,
            dismissalText: dismissedPlayerId === input.strikerId ? (wicketType ?? 'OUT') : null,
          },
        });

        // If non-striker was run out
        if (isWicket && dismissedPlayerId === input.nonStrikerId) {
          await tx.playerInningsStats.upsert({
            where: {
              matchId_cycle_inningsNumber_playerId: {
                matchId: input.matchId,
                cycle,
                inningsNumber,
                playerId: input.nonStrikerId,
              },
            },
            update: { isOut: true, dismissalText: wicketType ?? 'RUN_OUT' },
            create: {
              matchId: input.matchId,
              cycle,
              inningsNumber,
              playerId: input.nonStrikerId,
              isOut: true,
              dismissalText: wicketType ?? 'RUN_OUT',
            },
          });
        }

        // Update bowler stats (byes/leg-byes not charged to bowler)
        const bowlerRunsConceded = extraType === 'BYE' || extraType === 'LEG_BYE' ? 0 : runsTotal;
        const bowlerWicket = isWicket && isBowlerWicket(wicketType) ? 1 : 0;
        const isDotBall = isLegal && runsTotal === 0;
        await tx.playerInningsStats.upsert({
          where: {
            matchId_cycle_inningsNumber_playerId: {
              matchId: input.matchId,
              cycle,
              inningsNumber,
              playerId: input.bowlerId,
            },
          },
          update: {
            oversBowledLegal: { increment: isLegal ? 1 : 0 },
            runsConceded: { increment: bowlerRunsConceded },
            wickets: { increment: bowlerWicket },
            wides: { increment: extraType === 'WIDE' ? runsExtras : 0 },
            noBalls: { increment: extraType === 'NO_BALL' ? 1 : 0 },
            dotBalls: { increment: isDotBall ? 1 : 0 },
          },
          create: {
            matchId: input.matchId,
            cycle,
            inningsNumber,
            playerId: input.bowlerId,
            oversBowledLegal: isLegal ? 1 : 0,
            runsConceded: bowlerRunsConceded,
            wickets: bowlerWicket,
            wides: extraType === 'WIDE' ? runsExtras : 0,
            noBalls: extraType === 'NO_BALL' ? 1 : 0,
            dotBalls: isDotBall ? 1 : 0,
          },
        });

        await tx.match.update({
          where: { id: input.matchId },
          data: {
            currentSeq: seq,
            currentOver: overCompleted && !inningsCompleted ? over + 1 : over,
            currentLegalBall: overCompleted ? 0 : legalBallInOver,
            status: inningsCompleted
              ? inningsNumber === 1
                ? 'INNINGS_BREAK'
                : 'COMPLETED'
              : 'LIVE',
            ...(input.nextStrikerId !== undefined ? { strikerId: input.nextStrikerId } : {}),
            ...(input.nextNonStrikerId !== undefined
              ? { nonStrikerId: input.nextNonStrikerId }
              : {}),
            ...(input.nextBowlerId !== undefined ? { currentBowlerId: input.nextBowlerId } : {}),
          },
        });

        return {
          ball,
          commentary,
          innings,
          seq,
          cycle,
          overCompleted,
          inningsCompleted,
        };
      });
    },

    /**
     * Indexed replay query: returns all balls strictly after `since` ordered by seq ASC.
     */
    getBallsSince(matchId: string, since: number, limit = 200) {
      return prisma.ball.findMany({
        where: {
          matchId,
          seq: { gt: since },
        },
        orderBy: { seq: 'asc' },
        take: limit,
        include: {
          striker: { select: { id: true, shortName: true, name: true } },
          nonStriker: { select: { id: true, shortName: true, name: true } },
          bowler: { select: { id: true, shortName: true, name: true } },
          commentary: true,
        },
      });
    },

    async getOverRuns(
      matchId: string,
      cycle: number,
      inningsNumber: number,
      over: number,
    ): Promise<number> {
      const agg = await prisma.ball.aggregate({
        where: { matchId, cycle, inningsNumber, over },
        _sum: { runsTotal: true },
      });
      return agg._sum.runsTotal ?? 0;
    },
  };
}
