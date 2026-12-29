import type { AskResponse } from '@krikbuzz/contracts';
import type { PrismaClient } from '@prisma/client';
import { classifyIntentDeterministically } from '../ai/fallback.provider.js';
import { getLLMProvider, type AskIntent, type LLMProvider } from '../ai/index.js';
import { askIntentSchema } from '../ai/provider.js';
import { computeRequiredRunRate, computeRunRate, formatOvers } from '../domain/cricket.js';
import { AppError } from '../lib/errors.js';
import { getLiveScoreMatchById } from './live-scores-sync.service.js';

const REFUSAL_MESSAGE =
  "I can only answer questions using this match's stored live data (score, top scorer, top bowler, run rate, boundaries, extras, overs, recent balls, predictions, or innings summary). I can't answer that question.";

export function createAskService(prisma: PrismaClient, deps?: { provider?: LLMProvider }) {
  async function askMatch(params: {
    matchId: string;
    question: string;
    userId?: string | null;
  }): Promise<AskResponse & { intent: AskIntent['intent'] }> {
    const startedAt = Date.now();
    const match = await prisma.match.findUnique({ where: { id: params.matchId } });
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${params.matchId}" was not found.`);
    }

    const provider = deps?.provider ?? getLLMProvider();

    // Step 1: Deterministic pre-check for explicit out-of-scope questions
    const preCheck = classifyIntentDeterministically(params.question);
    let intent: AskIntent = preCheck;

    if (preCheck.intent !== 'OUT_OF_SCOPE' && provider.name !== 'FALLBACK') {
      try {
        const interpreted = await provider.interpretQuestion(params.question);
        const validated = askIntentSchema.safeParse(interpreted);
        intent = validated.success ? validated.data : { intent: 'OUT_OF_SCOPE' };
      } catch {
        // Safe fallback to deterministic intent classifier on LLM outage
        intent = preCheck;
      }
    }

    // Step 2: Execute allowlisted PostgreSQL query & build strictly grounded answer
    const cycle = match.currentCycle;
    const inningsNumber = intent.innings ?? match.currentInnings;
    let answer = REFUSAL_MESSAGE;
    let refused = false;
    let factsUsed: Record<string, unknown> = { intent: intent.intent, cycle, inningsNumber };

    const activeInnings = await prisma.innings.findUnique({
      where: {
        matchId_cycle_inningsNumber: { matchId: match.id, cycle, inningsNumber },
      },
    });

    // Real external matches (CricketData.org free tier) have innings/status summaries rather than ball rows.
    if (!match.isDemo && match.currentSeq === 0) {
      const external = await getLiveScoreMatchById(match.id);
      if (external) {
        const scoresSummary =
          external.scores.length > 0
            ? external.scores
                .map((s) => `${s.inning}: ${s.rawText ?? `${s.runs}/${s.wickets} (${s.overs} ov)`}`)
                .join(' · ')
            : 'No innings scores recorded yet.';

        let extAnswer = REFUSAL_MESSAGE;
        let extRefused = false;
        if (intent.intent === 'OUT_OF_SCOPE') {
          extRefused = true;
          extAnswer = REFUSAL_MESSAGE;
        } else if (
          intent.intent === 'CURRENT_SCORE' ||
          intent.intent === 'RUN_RATE' ||
          intent.intent === 'INNINGS_SUMMARY'
        ) {
          const crrNote =
            intent.intent === 'RUN_RATE' && activeInnings
              ? ` Current run rate is ${computeRunRate(activeInnings.runs, activeInnings.legalBalls)}.`
              : '';
          extAnswer = `${external.name} (${external.format}, ${external.category}). ${scoresSummary} Status: ${external.status}.${crrNote}`;
          factsUsed = {
            source: 'cricketdata',
            scores: external.scores,
            status: external.status,
            format: external.format,
            category: external.category,
          };
        } else if (intent.intent === 'PREDICTION_STATS') {
          const top = await prisma.leaderboardEntry.findFirst({
            where: { matchId: match.id, cycle },
            orderBy: [{ totalPoints: 'desc' }, { exactHits: 'desc' }, { updatedAt: 'asc' }],
            include: { user: { select: { name: true } } },
          });
          extAnswer = top
            ? `${top.user.name} leads the prediction leaderboard with ${top.totalPoints} points (${top.exactHits} exact, ${top.adjacentHits} adjacent).`
            : 'No predictions have been scored on the leaderboard for this match yet.';
        } else {
          extRefused = true;
          extAnswer = `Live ball-by-ball and individual player stats aren't provided by the free CricketData.org feed for this match. Current match snapshot: ${scoresSummary} Status: ${external.status}.`;
        }

        await prisma.aiInteractionLog.create({
          data: {
            matchId: match.id,
            userId: params.userId ?? null,
            question: params.question,
            answer: extAnswer,
            grounded: true,
            refused: extRefused,
            provider: provider.name,
            model: provider.model,
            latencyMs: Date.now() - startedAt,
            factsUsed: factsUsed as object,
          },
        });

        return {
          answer: extAnswer,
          grounded: true,
          refused: extRefused,
          intent: intent.intent,
          sourceSeq: match.currentSeq,
        };
      }
    }

    switch (intent.intent) {
      case 'OUT_OF_SCOPE': {
        refused = true;
        answer = REFUSAL_MESSAGE;
        break;
      }

      case 'CURRENT_SCORE': {
        if (!activeInnings) {
          refused = true;
          answer = 'No deliveries have been recorded for this innings yet.';
          break;
        }
        const overs = formatOvers(activeInnings.legalBalls);
        const crr = computeRunRate(activeInnings.runs, activeInnings.legalBalls);
        const targetPart =
          activeInnings.targetRuns !== null
            ? ` Target is ${activeInnings.targetRuns} (need ${Math.max(0, activeInnings.targetRuns - activeInnings.runs)} more).`
            : '';
        answer = `${activeInnings.battingTeam} are ${activeInnings.runs}/${activeInnings.wickets} in ${overs} overs (CRR ${crr}).${targetPart}`;
        factsUsed = {
          inningsNumber,
          runs: activeInnings.runs,
          wickets: activeInnings.wickets,
          overs,
          crr,
          targetRuns: activeInnings.targetRuns,
        };
        break;
      }

      case 'TOP_SCORER': {
        const top = await prisma.playerInningsStats.findFirst({
          where: { matchId: match.id, cycle, inningsNumber, ballsFaced: { gt: 0 } },
          orderBy: [{ runs: 'desc' }, { ballsFaced: 'asc' }],
          include: { player: { select: { name: true, shortName: true } } },
        });
        if (!top) {
          refused = true;
          answer = 'No batting statistics are available yet for the current innings.';
          break;
        }
        answer = `${top.player.shortName} is the top scorer in innings ${inningsNumber} with ${top.runs} runs off ${top.ballsFaced} balls (${top.fours} fours, ${top.sixes} sixes).`;
        factsUsed = {
          player: top.player.shortName,
          runs: top.runs,
          ballsFaced: top.ballsFaced,
          fours: top.fours,
          sixes: top.sixes,
        };
        break;
      }

      case 'TOP_BOWLER': {
        const top = await prisma.playerInningsStats.findFirst({
          where: {
            matchId: match.id,
            cycle,
            inningsNumber,
            OR: [{ oversBowledLegal: { gt: 0 } }, { wides: { gt: 0 } }, { noBalls: { gt: 0 } }],
          },
          orderBy: [{ wickets: 'desc' }, { runsConceded: 'asc' }],
          include: { player: { select: { name: true, shortName: true } } },
        });
        if (!top) {
          refused = true;
          answer = 'No bowling statistics are available yet for the current innings.';
          break;
        }
        const overs = formatOvers(top.oversBowledLegal);
        answer = `${top.player.shortName} leads the bowling in innings ${inningsNumber} with ${top.wickets}/${top.runsConceded} in ${overs} overs.`;
        factsUsed = {
          player: top.player.shortName,
          wickets: top.wickets,
          runsConceded: top.runsConceded,
          overs,
        };
        break;
      }

      case 'RUN_RATE': {
        if (!activeInnings) {
          refused = true;
          answer = 'Run rate is not available before deliveries are bowled.';
          break;
        }
        const crr = computeRunRate(activeInnings.runs, activeInnings.legalBalls);
        const rrr = computeRequiredRunRate(
          activeInnings.runs,
          activeInnings.legalBalls,
          match.oversPerInnings,
          activeInnings.targetRuns,
        );
        const rrrText = rrr !== null ? ` Required run rate is ${rrr}.` : '';
        answer = `${activeInnings.battingTeam}'s current run rate is ${crr} after ${formatOvers(activeInnings.legalBalls)} overs.${rrrText}`;
        factsUsed = { crr, rrr, legalBalls: activeInnings.legalBalls };
        break;
      }

      case 'EXTRAS': {
        if (!activeInnings) {
          refused = true;
          answer = 'No extras have been recorded yet.';
          break;
        }
        answer = `Extras stand at ${activeInnings.extras} (${activeInnings.wides} wides, ${activeInnings.noBalls} no-balls, ${activeInnings.byes} byes, ${activeInnings.legByes} leg-byes).`;
        factsUsed = {
          extras: activeInnings.extras,
          wides: activeInnings.wides,
          noBalls: activeInnings.noBalls,
          byes: activeInnings.byes,
          legByes: activeInnings.legByes,
        };
        break;
      }

      case 'BOUNDARIES': {
        const agg = await prisma.playerInningsStats.aggregate({
          where: { matchId: match.id, cycle, inningsNumber },
          _sum: { fours: true, sixes: true },
        });
        const fours = agg._sum.fours ?? 0;
        const sixes = agg._sum.sixes ?? 0;
        answer = `In innings ${inningsNumber}, ${activeInnings?.battingTeam ?? 'the batting team'} has hit ${fours} fours and ${sixes} sixes.`;
        factsUsed = { fours, sixes, inningsNumber };
        break;
      }

      case 'OVER_SUMMARY': {
        const targetOver = intent.over ?? match.currentOver;
        const overBalls = await prisma.ball.findMany({
          where: { matchId: match.id, cycle, inningsNumber, over: targetOver },
          orderBy: { seq: 'asc' },
          select: { eventCode: true, runsTotal: true, isWicket: true },
        });
        if (overBalls.length === 0) {
          refused = true;
          answer = `No deliveries have been recorded yet for innings ${inningsNumber}, over ${targetOver}.`;
          break;
        }
        const totalRuns = overBalls.reduce((sum, b) => sum + b.runsTotal, 0);
        const wickets = overBalls.filter((b) => b.isWicket).length;
        const seqCodes = overBalls.map((b) => b.eventCode).join(', ');
        answer = `Innings ${inningsNumber}, over ${targetOver}: ${totalRuns} runs, ${wickets} wicket${wickets === 1 ? '' : 's'} (${seqCodes}).`;
        factsUsed = { over: targetOver, totalRuns, wickets, events: seqCodes };
        break;
      }

      case 'RECENT_BALLS': {
        const recent = await prisma.ball.findMany({
          where: { matchId: match.id, cycle },
          orderBy: { seq: 'desc' },
          take: 6,
          select: { seq: true, eventCode: true, over: true, ballInOver: true },
        });
        if (recent.length === 0) {
          refused = true;
          answer = 'No balls have been bowled yet in the current cycle.';
          break;
        }
        const formatted = recent
          .reverse()
          .map((b) => `${b.over - 1}.${b.ballInOver} (${b.eventCode})`)
          .join(', ');
        answer = `Last ${recent.length} deliveries: ${formatted}.`;
        factsUsed = { balls: recent };
        break;
      }

      case 'PREDICTION_STATS': {
        const top = await prisma.leaderboardEntry.findFirst({
          where: { matchId: match.id, cycle },
          orderBy: [{ totalPoints: 'desc' }, { exactHits: 'desc' }, { updatedAt: 'asc' }],
          include: { user: { select: { name: true } } },
        });
        if (!top) {
          answer = 'No predictions have been scored on the leaderboard for the current cycle yet.';
          break;
        }
        answer = `${top.user.name} leads the prediction leaderboard with ${top.totalPoints} points (${top.exactHits} exact, ${top.adjacentHits} adjacent).`;
        factsUsed = { leader: top.user.name, points: top.totalPoints, exact: top.exactHits };
        break;
      }

      case 'INNINGS_SUMMARY': {
        const summary = await prisma.inningsSummary.findFirst({
          where: { matchId: match.id, cycle },
          orderBy: { inningsNumber: 'desc' },
        });
        if (!summary) {
          refused = true;
          answer = 'No completed innings summary is available yet for the current cycle.';
          break;
        }
        const highlights = Array.isArray(summary.highlights)
          ? (summary.highlights as string[]).join(' ')
          : '';
        answer = `${summary.summaryText} ${highlights}`.trim();
        factsUsed = { summaryId: summary.id, inningsNumber: summary.inningsNumber };
        break;
      }
    }

    await prisma.aiInteractionLog.create({
      data: {
        matchId: match.id,
        userId: params.userId ?? null,
        question: params.question,
        answer,
        grounded: true,
        refused,
        provider: provider.name,
        model: provider.model,
        latencyMs: Date.now() - startedAt,
        factsUsed: factsUsed as object,
      },
    });

    return {
      answer,
      grounded: true,
      refused,
      intent: intent.intent,
      sourceSeq: match.currentSeq,
    };
  }

  return {
    askMatch,
  };
}
