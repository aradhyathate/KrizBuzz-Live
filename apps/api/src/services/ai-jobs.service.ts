import type { BallDto, ScorecardDto } from '@krikbuzz/contracts';
import type { PrismaClient } from '@prisma/client';
import {
  buildDeterministicCommentary,
  buildDeterministicInningsSummary,
  sanitizeOneLineCommentary,
  verifyTextNumbersAgainstFacts,
} from '../ai/guardrails.js';
import {
  getLLMProvider,
  type CommentaryInput,
  type InningsSummaryInput,
  type LLMProvider,
} from '../ai/index.js';
import { computeRunRate, formatOvers } from '../domain/cricket.js';
import { createCommentaryRepository } from '../repositories/commentary.repository.js';
import { createSummaryRepository } from '../repositories/summary.repository.js';
import { publishMatchEvent } from './match-events.publisher.js';

export interface CommentaryJobPayload {
  matchId: string;
  cycle: number;
  seq: number;
  input: CommentaryInput;
}

export interface InningsSummaryJobPayload {
  matchId: string;
  cycle: number;
  inningsNumber: 1 | 2;
}

export function buildCommentaryInputFromBall(
  ball: BallDto,
  scorecard: ScorecardDto,
): CommentaryInput {
  return {
    seq: ball.seq,
    overLabel: ball.overLabel,
    eventCode: ball.eventCode,
    runsTotal: ball.runsTotal,
    runsBat: ball.runsBat,
    runsExtras: ball.runsExtras,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    strikerName: ball.striker.name,
    bowlerName: ball.bowler.name,
    battingTeam: scorecard.battingTeam,
    scoreRuns: scorecard.runs,
    scoreWickets: scorecard.wickets,
    scoreOvers: scorecard.overs,
  };
}

export async function processCommentaryJob(
  prisma: PrismaClient,
  payload: CommentaryJobPayload,
  overrideProvider?: LLMProvider,
): Promise<{ text: string; source: 'GEMINI' | 'FALLBACK' }> {
  const startedAt = Date.now();
  const provider = overrideProvider ?? getLLMProvider();
  const commentaryRepo = createCommentaryRepository(prisma);

  let text = buildDeterministicCommentary(payload.input);
  let source: 'GEMINI' | 'FALLBACK' = 'FALLBACK';

  if (provider.name !== 'FALLBACK') {
    try {
      const raw = await provider.generateCommentary(payload.input);
      const cleaned = sanitizeOneLineCommentary(raw);
      const check = verifyTextNumbersAgainstFacts(cleaned, payload.input, ['1', '2']);
      if (cleaned.length >= 8 && check.valid) {
        text = cleaned;
        source = 'GEMINI';
      }
    } catch {
      // Fallback already populated
      source = 'FALLBACK';
    }
  }

  await commentaryRepo.saveResult({
    matchId: payload.matchId,
    seq: payload.seq,
    text,
    source,
    status: 'READY',
    model: source === 'GEMINI' ? provider.model : 'deterministic-fallback-v1',
    latencyMs: Date.now() - startedAt,
  });

  await publishMatchEvent(payload.matchId, {
    type: 'commentary',
    matchId: payload.matchId,
    cycle: payload.cycle,
    seq: payload.seq,
    commentary: text,
    source,
  });

  return { text, source };
}

export async function buildInningsSummaryFactPack(
  prisma: PrismaClient,
  payload: InningsSummaryJobPayload,
): Promise<InningsSummaryInput | null> {
  const innings = await prisma.innings.findUnique({
    where: {
      matchId_cycle_inningsNumber: {
        matchId: payload.matchId,
        cycle: payload.cycle,
        inningsNumber: payload.inningsNumber,
      },
    },
  });
  if (!innings) return null;

  const [topBatterRow, topBowlerRow, boundaryAgg, overBalls] = await Promise.all([
    prisma.playerInningsStats.findFirst({
      where: {
        matchId: payload.matchId,
        cycle: payload.cycle,
        inningsNumber: payload.inningsNumber,
        ballsFaced: { gt: 0 },
      },
      orderBy: [{ runs: 'desc' }, { ballsFaced: 'asc' }],
      include: { player: { select: { shortName: true } } },
    }),
    prisma.playerInningsStats.findFirst({
      where: {
        matchId: payload.matchId,
        cycle: payload.cycle,
        inningsNumber: payload.inningsNumber,
        OR: [{ oversBowledLegal: { gt: 0 } }, { wides: { gt: 0 } }, { noBalls: { gt: 0 } }],
      },
      orderBy: [{ wickets: 'desc' }, { runsConceded: 'asc' }],
      include: { player: { select: { shortName: true } } },
    }),
    prisma.playerInningsStats.aggregate({
      where: {
        matchId: payload.matchId,
        cycle: payload.cycle,
        inningsNumber: payload.inningsNumber,
      },
      _sum: { fours: true, sixes: true },
    }),
    prisma.ball.findMany({
      where: {
        matchId: payload.matchId,
        cycle: payload.cycle,
        inningsNumber: payload.inningsNumber,
      },
      select: { over: true, runsTotal: true, isWicket: true },
    }),
  ]);

  const overStats = new Map<number, { runs: number; wickets: number }>();
  for (const b of overBalls) {
    const entry = overStats.get(b.over) ?? { runs: 0, wickets: 0 };
    entry.runs += b.runsTotal;
    if (b.isWicket) entry.wickets += 1;
    overStats.set(b.over, entry);
  }

  let turningPointOver: { over: number; runs: number; wickets: number } | null = null;
  let bestImpact = -1;
  for (const [over, st] of overStats.entries()) {
    const impact = st.runs + st.wickets * 10;
    if (impact > bestImpact) {
      bestImpact = impact;
      turningPointOver = { over, runs: st.runs, wickets: st.wickets };
    }
  }

  return {
    inningsNumber: payload.inningsNumber,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    runs: innings.runs,
    wickets: innings.wickets,
    overs: formatOvers(innings.legalBalls),
    runRate: computeRunRate(innings.runs, innings.legalBalls),
    extras: innings.extras,
    fours: boundaryAgg._sum.fours ?? 0,
    sixes: boundaryAgg._sum.sixes ?? 0,
    targetRuns: innings.targetRuns,
    topBatter: topBatterRow
      ? {
          name: topBatterRow.player.shortName,
          runs: topBatterRow.runs,
          balls: topBatterRow.ballsFaced,
          fours: topBatterRow.fours,
          sixes: topBatterRow.sixes,
        }
      : null,
    topBowler: topBowlerRow
      ? {
          name: topBowlerRow.player.shortName,
          wickets: topBowlerRow.wickets,
          runsConceded: topBowlerRow.runsConceded,
          overs: formatOvers(topBowlerRow.oversBowledLegal),
        }
      : null,
    turningPointOver,
  };
}

export async function processInningsSummaryJob(
  prisma: PrismaClient,
  payload: InningsSummaryJobPayload,
  overrideProvider?: LLMProvider,
): Promise<{ summaryText: string; highlights: [string, string, string]; provider: string } | null> {
  const facts = await buildInningsSummaryFactPack(prisma, payload);
  if (!facts) return null;

  const provider = overrideProvider ?? getLLMProvider();
  const summaryRepo = createSummaryRepository(prisma);

  let output = buildDeterministicInningsSummary(facts);
  let usedProvider = 'FALLBACK';

  if (provider.name !== 'FALLBACK') {
    try {
      const candidate = await provider.generateInningsSummary(facts);
      const validCount = Array.isArray(candidate.highlights) && candidate.highlights.length === 3;
      const combinedText = [candidate.summaryText, ...candidate.highlights].join(' ');
      const check = verifyTextNumbersAgainstFacts(combinedText, facts, ['1', '2', '3']);
      if (validCount && check.valid) {
        output = candidate;
        usedProvider = provider.name;
      }
    } catch {
      usedProvider = 'FALLBACK';
    }
  }

  await summaryRepo.upsert({
    matchId: payload.matchId,
    cycle: payload.cycle,
    inningsNumber: payload.inningsNumber,
    summaryText: output.summaryText,
    highlights: output.highlights,
    statsSnapshot: facts as unknown as object,
    provider: usedProvider,
  });

  await publishMatchEvent(payload.matchId, {
    type: 'innings_summary',
    matchId: payload.matchId,
    cycle: payload.cycle,
    innings: payload.inningsNumber,
    summaryText: output.summaryText,
    highlights: output.highlights,
  });

  return {
    summaryText: output.summaryText,
    highlights: output.highlights,
    provider: usedProvider,
  };
}
