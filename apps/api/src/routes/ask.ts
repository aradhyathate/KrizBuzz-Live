import { askRequestSchema } from '@krikbuzz/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { getPrisma } from '../db/prisma.js';
import { AppError } from '../lib/errors.js';
import { extractBearerToken } from '../plugins/auth.js';
import { verifyAccessToken } from '../lib/jwt.js';
import { createSummaryRepository } from '../repositories/summary.repository.js';
import { createAskService } from '../services/ask.service.js';
import { ensureMatchSynced } from '../services/live-scores-sync.service.js';

export const askRoutes: FastifyPluginAsync = async (app) => {
  const prisma = getPrisma();
  const askService = createAskService(prisma);
  const summaryRepo = createSummaryRepository(prisma);

  // Required contract: POST /api/matches/:id/ask { question } -> { "answer": "..." }
  app.post<{ Params: { id: string } }>('/api/matches/:id/ask', async (request, reply) => {
    await ensureMatchSynced(prisma, request.params.id);
    const body = askRequestSchema.parse(request.body);

    // Optional auth user capture for audit logging (Ask works for incognito/public fans too)
    let userId: string | null = null;
    const token = extractBearerToken(request.headers.authorization);
    if (token) {
      try {
        const claims = await verifyAccessToken(token);
        userId = claims.sub;
      } catch {
        userId = null;
      }
    }

    const result = await askService.askMatch({
      matchId: request.params.id,
      question: body.question,
      userId,
    });

    return reply.code(200).send(result);
  });

  // Supporting endpoint: G2 persisted innings summaries (3 highlights each)
  app.get<{ Params: { id: string } }>('/api/matches/:id/summaries', async (request, reply) => {
    const { match } = await ensureMatchSynced(prisma, request.params.id);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${request.params.id}" was not found.`);
    }

    const rows = await summaryRepo.listByMatch(match.id, match.currentCycle);
    const summaries = rows.map((row) => ({
      id: row.id,
      matchId: row.matchId,
      cycle: row.cycle,
      innings: row.inningsNumber === 2 ? 2 : 1,
      summaryText: row.summaryText,
      highlights: row.highlights,
      provider: row.provider,
      createdAt: row.createdAt.toISOString(),
    }));

    return reply.code(200).send({ summaries });
  });
};
