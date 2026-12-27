import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getWorldLiveScores } from '../services/live-scores.service.js';

const querySchema = z.object({
  format: z.enum(['ALL', 'TEST', 'ODI', 'T20', 'OTHER']).optional().default('ALL'),
  category: z.enum(['ALL', 'MEN', 'WOMEN']).optional().default('ALL'),
  state: z.enum(['ALL', 'LIVE', 'UPCOMING', 'RESULT']).optional().default('ALL'),
  scope: z.enum(['ALL', 'INTERNATIONAL', 'DOMESTIC']).optional().default('ALL'),
  liveOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const liveScoresRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/live-scores', async (request, reply) => {
    const query = querySchema.parse(request.query ?? {});
    const result = await getWorldLiveScores();

    const filtered = result.matches.filter((match) => {
      if (query.format !== 'ALL' && match.format !== query.format) return false;
      if (query.category !== 'ALL' && match.category !== query.category) return false;
      if (query.state !== 'ALL' && match.matchState !== query.state) return false;
      if (query.scope === 'INTERNATIONAL' && !match.isInternational) return false;
      if (query.scope === 'DOMESTIC' && match.isInternational) return false;
      if (query.liveOnly && !match.isLive) return false;
      return true;
    });

    return reply.code(200).send({
      ...result,
      matches: filtered,
    });
  });
};
