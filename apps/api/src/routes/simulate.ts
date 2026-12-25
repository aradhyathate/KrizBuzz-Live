import { simulateRequestSchema } from '@krikbuzz/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { getPrisma } from '../db/prisma.js';
import { AppError } from '../lib/errors.js';
import { requireRole } from '../plugins/auth.js';
import { buildCommentaryInputFromBall } from '../services/ai-jobs.service.js';
import {
  publishCommittedBall,
  publishMatchEvent,
  publishMatchReset,
} from '../services/match-events.publisher.js';
import { createPredictionService } from '../services/prediction.service.js';
import { createPushService } from '../services/push.service.js';
import { createScoringEngineService } from '../services/scoring-engine.service.js';
import { DEFAULT_SIM_INTERVAL_MS } from '../services/simulator.service.js';
import { enqueueCommentary, enqueueInningsSummary } from '../workers/ai.workers.js';

export const simulateRoutes: FastifyPluginAsync = async (app) => {
  const prisma = getPrisma();
  const scoring = createScoringEngineService(prisma);
  const predictionService = createPredictionService(prisma);
  const pushService = createPushService(prisma);

  async function publishPostDeliveryLifecycle(
    matchId: string,
    result: Awaited<ReturnType<typeof scoring.playNextDelivery>>,
  ) {
    if (result.resetOccurred) {
      await publishMatchReset({
        matchId,
        newCycle: result.cycle,
        startSeq: result.seq,
        scorecard: result.scorecard,
      });
    }
    await publishCommittedBall({
      matchId,
      cycle: result.cycle,
      seq: result.seq,
      ball: result.ball,
      scorecard: result.scorecard,
    });
    // Non-blocking AI commentary & summary enqueue (NEVER blocks live ball broadcast)
    void enqueueCommentary({
      matchId,
      cycle: result.cycle,
      seq: result.seq,
      input: buildCommentaryInputFromBall(result.ball, result.scorecard),
    });
    if (result.ball.isWicket) {
      void pushService.sendWicketNotifications({
        matchId,
        seq: result.seq,
        title: `WICKET! ${result.scorecard.battingTeam} ${result.scorecard.runs}/${result.scorecard.wickets}`,
        body: `${result.ball.striker.name} out (${result.ball.wicketType ?? 'OUT'}) off ${result.ball.bowler.name} at ${result.ball.overLabel}.`,
        url: `/matches/${encodeURIComponent(matchId)}`,
        tag: `wicket-${matchId}-${result.seq}`,
      });
    }
    if (result.inningsCompleted) {
      void enqueueInningsSummary({
        matchId,
        cycle: result.cycle,
        inningsNumber: result.ball.innings,
      });
    }
    if (result.ball.deliveryIndex === 1) {
      await publishMatchEvent(matchId, {
        type: 'prediction_update',
        matchId,
        cycle: result.cycle,
        innings: result.ball.innings,
        over: result.ball.over,
        status: 'LOCKED',
      });
    }
    if (result.overCompleted || result.inningsCompleted) {
      await predictionService.scoreAndBroadcastOver({
        matchId,
        cycle: result.cycle,
        inningsNumber: result.ball.innings,
        over: result.ball.over,
      });
    }
  }

  // Required contract: POST /api/matches/:id/simulate (strictly ADMIN role only)
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/simulate',
    { preHandler: [requireRole('admin')] },
    async (request, reply) => {
      const matchId = request.params.id;
      const body = simulateRequestSchema.parse(request.body ?? {});

      const match = await prisma.match.findUnique({ where: { id: matchId } });
      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
      }

      switch (body.action) {
        case 'start': {
          const intervalMs = body.intervalMs ?? DEFAULT_SIM_INTERVAL_MS;
          const state = await prisma.simulatorState.upsert({
            where: { matchId },
            update: { enabled: true, isPaused: false, intervalMs },
            create: { matchId, enabled: true, isPaused: false, intervalMs },
          });
          return reply.code(200).send({
            matchId,
            action: 'start',
            cycle: match.currentCycle,
            seq: match.currentSeq,
            enabled: state.enabled,
            intervalMs: state.intervalMs,
          });
        }

        case 'pause': {
          const state = await prisma.simulatorState.upsert({
            where: { matchId },
            update: { isPaused: true },
            create: {
              matchId,
              enabled: true,
              isPaused: true,
              intervalMs: DEFAULT_SIM_INTERVAL_MS,
            },
          });
          return reply.code(200).send({
            matchId,
            action: 'pause',
            cycle: match.currentCycle,
            seq: match.currentSeq,
            enabled: state.enabled && !state.isPaused,
            intervalMs: state.intervalMs,
          });
        }

        case 'reset': {
          const reset = await scoring.resetMatchCycle(matchId);
          // Publish ONLY after PostgreSQL commit
          await publishMatchReset({
            matchId,
            newCycle: reset.match.currentCycle,
            startSeq: reset.match.currentSeq + 1,
            scorecard: reset.scorecard,
          });
          return reply.code(200).send({
            matchId,
            action: 'reset',
            cycle: reset.match.currentCycle,
            seq: reset.match.currentSeq,
            scorecard: reset.scorecard,
          });
        }

        case 'complete_over': {
          const deliveries = await scoring.completeCurrentOver(matchId);
          for (const d of deliveries) {
            await publishPostDeliveryLifecycle(matchId, d);
          }
          const last = deliveries[deliveries.length - 1];
          return reply.code(200).send({
            matchId,
            action: 'complete_over',
            cycle: last?.cycle ?? match.currentCycle,
            seq: last?.seq ?? match.currentSeq,
            deliveriesCount: deliveries.length,
            ball: last?.ball ?? null,
            scorecard: last?.scorecard ?? null,
          });
        }

        case 'complete_innings': {
          const last = await scoring.completeCurrentInnings(matchId);
          if (last) {
            await publishPostDeliveryLifecycle(matchId, last);
          }
          return reply.code(200).send({
            matchId,
            action: 'complete_innings',
            cycle: last?.cycle ?? match.currentCycle,
            seq: last?.seq ?? match.currentSeq,
            matchStatus: last?.matchStatus ?? match.status,
            ball: last?.ball ?? null,
            scorecard: last?.scorecard ?? null,
          });
        }

        case 'step':
        default: {
          const result = await scoring.playNextDelivery(matchId, {
            outcome: body.outcome,
          });
          await publishPostDeliveryLifecycle(matchId, result);
          const state = await prisma.simulatorState.findUnique({ where: { matchId } });
          return reply.code(200).send({
            matchId,
            action: 'step',
            cycle: result.cycle,
            seq: result.seq,
            enabled: state ? state.enabled && !state.isPaused : false,
            intervalMs: state?.intervalMs ?? DEFAULT_SIM_INTERVAL_MS,
            matchStatus: result.matchStatus,
            overCompleted: result.overCompleted,
            inningsCompleted: result.inningsCompleted,
            resetOccurred: result.resetOccurred,
            ball: result.ball,
            scorecard: result.scorecard,
          });
        }
      }
    },
  );
};
