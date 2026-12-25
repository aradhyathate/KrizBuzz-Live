import type { BallDto, ScorecardDto, SimulateOutcome } from '@krikbuzz/contracts';
import type { Ball, Innings, Match, Player, PrismaClient } from '@prisma/client';
import {
  computeRequiredRunRate,
  computeRunRate,
  formatOvers,
  isLegalDelivery,
  outcomeToDeliverySpec,
  pickRandomOutcome,
  shouldRotateStrike,
} from '../domain/cricket.js';
import { AppError } from '../lib/errors.js';
import { createBallRepository } from '../repositories/ball.repository.js';
import { createMatchRepository } from '../repositories/match.repository.js';

export interface PlayDeliveryResult {
  ball: BallDto;
  scorecard: ScorecardDto;
  matchStatus: Match['status'];
  cycle: number;
  seq: number;
  overCompleted: boolean;
  inningsCompleted: boolean;
  resetOccurred: boolean;
}

export function toScorecardDto(innings: Innings, oversPerInnings: number): ScorecardDto {
  const overs = formatOvers(innings.legalBalls);
  const runRate = computeRunRate(innings.runs, innings.legalBalls);
  const requiredRunRate =
    innings.inningsNumber === 2
      ? computeRequiredRunRate(
          innings.runs,
          innings.legalBalls,
          oversPerInnings,
          innings.targetRuns,
        )
      : null;

  return {
    inningsNumber: innings.inningsNumber === 2 ? 2 : 1,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    overs,
    runRate,
    extras: innings.extras,
    targetRuns: innings.targetRuns,
    requiredRunRate,
  };
}

export function toBallDto(params: {
  ball: Ball;
  striker: Pick<Player, 'id' | 'shortName' | 'name'>;
  nonStriker: Pick<Player, 'id' | 'shortName' | 'name'>;
  bowler: Pick<Player, 'id' | 'shortName' | 'name'>;
  innings: Innings;
  commentaryText?: string | null;
}): BallDto {
  const { ball, striker, nonStriker, bowler, innings } = params;
  const completedOversBefore = ball.over - 1;
  const overLabel = `${completedOversBefore}.${ball.ballInOver}`;

  return {
    seq: ball.seq,
    cycle: ball.cycle,
    innings: ball.inningsNumber === 2 ? 2 : 1,
    over: ball.over,
    ballInOver: ball.ballInOver,
    deliveryIndex: ball.deliveryIndex,
    overLabel,
    striker: { id: striker.id, name: striker.shortName || striker.name },
    nonStriker: { id: nonStriker.id, name: nonStriker.shortName || nonStriker.name },
    bowler: { id: bowler.id, name: bowler.shortName || bowler.name },
    runsBat: ball.runsBat,
    runsExtras: ball.runsExtras,
    runsTotal: ball.runsTotal,
    extraType: ball.extraType,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedPlayer: ball.dismissedPlayerId
      ? ball.dismissedPlayerId === striker.id
        ? { id: striker.id, name: striker.shortName || striker.name }
        : { id: nonStriker.id, name: nonStriker.shortName || nonStriker.name }
      : null,
    eventCode: ball.eventCode,
    commentary: params.commentaryText ?? ball.commentaryText,
    commentaryStatus: ball.commentaryStatus,
    scoreAfter: {
      runs: innings.runs,
      wickets: innings.wickets,
      overs: formatOvers(innings.legalBalls),
      runRate: computeRunRate(innings.runs, innings.legalBalls),
    },
    createdAt: ball.createdAt.toISOString(),
  };
}

function selectNextBowler(bowlingSquad: Player[], currentBowlerId: string): Player {
  const eligible = bowlingSquad.filter(
    (p) => (p.role === 'BOWLER' || p.role === 'ALL_ROUNDER') && p.id !== currentBowlerId,
  );
  if (eligible.length > 0) {
    const idx = eligible.findIndex((p) => p.id !== currentBowlerId);
    const chosen = eligible[(idx + Math.floor(Math.random() * eligible.length)) % eligible.length];
    if (chosen) return chosen;
  }
  const fallback = bowlingSquad.find((p) => p.id !== currentBowlerId) ?? bowlingSquad[0];
  if (!fallback) {
    throw new Error('Bowling squad has no players');
  }
  return fallback;
}

export function createScoringEngineService(prisma: PrismaClient) {
  const matches = createMatchRepository(prisma);
  const balls = createBallRepository(prisma);

  async function ensureActiveState(matchId: string): Promise<{
    match: Match;
    resetOccurred: boolean;
  }> {
    let match = await prisma.match.findUnique({ where: { id: matchId } });
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }

    let resetOccurred = false;

    if (match.status === 'INNINGS_BREAK') {
      const transitioned = await matches.startSecondInnings(matchId);
      match = transitioned.match;
    } else if (match.status === 'COMPLETED') {
      if (match.isDemo) {
        const cycled = await matches.advanceCycle(matchId);
        match = cycled.match;
        resetOccurred = true;
      } else {
        throw new AppError(409, 'VALIDATION_ERROR', `Match "${matchId}" is already completed.`);
      }
    }

    return { match, resetOccurred };
  }

  async function playNextDelivery(
    matchId: string,
    options?: { outcome?: SimulateOutcome; rng?: () => number },
  ): Promise<PlayDeliveryResult> {
    const { match, resetOccurred } = await ensureActiveState(matchId);

    const players = await prisma.player.findMany({
      where: { matchId },
      orderBy: { battingOrder: 'asc' },
    });

    const battingTeam = match.battingTeam ?? match.shortA;
    const bowlingTeam = match.bowlingTeam ?? match.shortB;
    const battingSquad = players.filter((p) => p.team === battingTeam);
    const bowlingSquad = players.filter((p) => p.team === bowlingTeam);

    const striker = battingSquad.find((p) => p.id === match.strikerId) ?? battingSquad[0];
    const nonStriker =
      battingSquad.find((p) => p.id === match.nonStrikerId && p.id !== striker?.id) ??
      battingSquad[1] ??
      battingSquad[0];
    const bowler =
      bowlingSquad.find((p) => p.id === match.currentBowlerId) ??
      bowlingSquad.find((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER') ??
      bowlingSquad[0];

    if (!striker || !nonStriker || !bowler) {
      throw new AppError(500, 'INTERNAL_ERROR', `Match "${matchId}" is missing player rosters.`);
    }

    const rng = options?.rng ?? Math.random;
    const outcome = options?.outcome ?? pickRandomOutcome(rng);
    const spec = outcomeToDeliverySpec(outcome, rng);

    const dismissedPlayerId = spec.isWicket
      ? spec.wicketType === 'RUN_OUT' && rng() < 0.25
        ? nonStriker.id
        : striker.id
      : null;

    // Determine next striker/non-striker after runs, wicket replacement, and end-of-over swap
    const existingStats = await prisma.playerInningsStats.findMany({
      where: {
        matchId,
        cycle: match.currentCycle,
        inningsNumber: match.currentInnings,
        isOut: true,
      },
      select: { playerId: true },
    });
    const outIds = new Set(existingStats.map((s) => s.playerId));
    if (dismissedPlayerId) outIds.add(dismissedPlayerId);

    let nextStrikerId = striker.id;
    let nextNonStrikerId = nonStriker.id;

    if (dismissedPlayerId) {
      const incomingBatter = battingSquad.find(
        (p) => !outIds.has(p.id) && p.id !== striker.id && p.id !== nonStriker.id,
      );
      if (incomingBatter) {
        if (dismissedPlayerId === striker.id) {
          nextStrikerId = incomingBatter.id;
        } else {
          nextNonStrikerId = incomingBatter.id;
        }
      }
    }

    if (
      shouldRotateStrike({
        extraType: spec.extraType,
        runsBat: spec.runsBat,
        runsExtras: spec.runsExtras,
      })
    ) {
      const tmp = nextStrikerId;
      nextStrikerId = nextNonStrikerId;
      nextNonStrikerId = tmp;
    }

    const isLegal = isLegalDelivery(spec.extraType);
    const willCompleteOver = isLegal && match.currentLegalBall + 1 === 6;

    let nextBowlerId = bowler.id;
    if (willCompleteOver) {
      const tmp = nextStrikerId;
      nextStrikerId = nextNonStrikerId;
      nextNonStrikerId = tmp;
      nextBowlerId = selectNextBowler(bowlingSquad, bowler.id).id;
    }

    const committed = await balls.commitBallWithSeq({
      matchId,
      strikerId: striker.id,
      nonStrikerId: nonStriker.id,
      bowlerId: bowler.id,
      runsBat: spec.runsBat,
      runsExtras: spec.runsExtras,
      extraType: spec.extraType,
      isWicket: spec.isWicket,
      wicketType: spec.wicketType,
      dismissedPlayerId,
      nextStrikerId,
      nextNonStrikerId,
      nextBowlerId,
    });

    const ballDto = toBallDto({
      ball: committed.ball,
      striker,
      nonStriker,
      bowler,
      innings: committed.innings,
    });

    const scorecard = toScorecardDto(committed.innings, match.oversPerInnings);
    const matchStatus: Match['status'] = committed.inningsCompleted
      ? committed.innings.inningsNumber === 1
        ? 'INNINGS_BREAK'
        : 'COMPLETED'
      : 'LIVE';

    return {
      ball: ballDto,
      scorecard,
      matchStatus,
      cycle: committed.cycle,
      seq: committed.seq,
      overCompleted: committed.overCompleted,
      inningsCompleted: committed.inningsCompleted,
      resetOccurred,
    };
  }

  async function completeCurrentOver(matchId: string): Promise<PlayDeliveryResult[]> {
    const results: PlayDeliveryResult[] = [];
    for (let safety = 0; safety < 30; safety += 1) {
      const res = await playNextDelivery(matchId);
      results.push(res);
      if (res.overCompleted || res.inningsCompleted) break;
    }
    return results;
  }

  async function completeCurrentInnings(matchId: string): Promise<PlayDeliveryResult | null> {
    const match = await prisma.match.findUnique({ where: { id: matchId } });
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }

    let lastResult: PlayDeliveryResult | null = null;
    const maxDeliveries = match.oversPerInnings * 6 + 40;
    for (let i = 0; i < maxDeliveries; i += 1) {
      const res = await playNextDelivery(matchId, { outcome: 'WICKET' });
      lastResult = res;
      if (res.inningsCompleted) break;
    }
    return lastResult;
  }

  async function resetMatchCycle(matchId: string): Promise<{
    match: Match;
    scorecard: ScorecardDto;
  }> {
    const exists = await prisma.match.findUnique({ where: { id: matchId } });
    if (!exists) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }
    const { match, innings } = await matches.advanceCycle(matchId);
    return {
      match,
      scorecard: toScorecardDto(innings, match.oversPerInnings),
    };
  }

  async function getScoreboardSnapshot(matchId: string) {
    const match = await matches.findById(matchId);
    if (!match) return null;
    const innings = await matches.getActiveInnings(
      matchId,
      match.currentCycle,
      match.currentInnings,
    );
    return {
      match,
      scorecard: innings ? toScorecardDto(innings, match.oversPerInnings) : null,
    };
  }

  return {
    playNextDelivery,
    completeCurrentOver,
    completeCurrentInnings,
    resetMatchCycle,
    getScoreboardSnapshot,
  };
}

export type ScoringEngineService = ReturnType<typeof createScoringEngineService>;
