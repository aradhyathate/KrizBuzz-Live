import { submitPredictionRequestSchema } from '@krikbuzz/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { requireAuth } from '../plugins/auth.js';
import { ensureMatchSynced } from '../services/live-scores-sync.service.js';
import { createPredictionService } from '../services/prediction.service.js';

const leaderboardQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const predictionRoutes: FastifyPluginAsync = async (app) => {
  const prisma = getPrisma();
  const predictionService = createPredictionService(prisma);

  // Required contract: POST /api/matches/:id/predictions { innings, over, bucket }
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/predictions',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      await ensureMatchSynced(prisma, request.params.id);
      const input = submitPredictionRequestSchema.parse(request.body);
      const prediction = await predictionService.submitPrediction({
        matchId: request.params.id,
        userId: request.authUser!.sub,
        input,
      });
      return reply.code(201).send({ prediction });
    },
  );

  // Required contract: GET /api/matches/:id/leaderboard
  app.get<{ Params: { id: string } }>('/api/matches/:id/leaderboard', async (request, reply) => {
    await ensureMatchSynced(prisma, request.params.id);
    const query = leaderboardQuerySchema.parse(request.query);
    const result = await predictionService.getLeaderboard(request.params.id, query.limit);
    return reply.code(200).send(result);
  });

  // Supporting endpoint: current user's predictions for active cycle
  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/predictions/me',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      await ensureMatchSynced(prisma, request.params.id);
      const predictions = await predictionService.getUserPredictions(
        request.params.id,
        request.authUser!.sub,
      );
      return reply.code(200).send({ predictions });
    },
  );
};
