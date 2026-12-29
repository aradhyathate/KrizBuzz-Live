import { chatHistoryQuerySchema, chatRequestSchema } from '@krikbuzz/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { getPrisma } from '../db/prisma.js';
import { AppError } from '../lib/errors.js';
import { requireAuth } from '../plugins/auth.js';
import { createChatService } from '../services/chat.service.js';
import { ensureMatchSynced } from '../services/live-scores-sync.service.js';

export const chatRoutes: FastifyPluginAsync = async (app) => {
  const prisma = getPrisma();
  const chatService = createChatService(prisma);

  // Required contract: POST /api/matches/:id/chat { text } (422 blocked, 429 rate limit)
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/chat',
    { preHandler: [requireAuth] },
    async (request, reply) => {
      await ensureMatchSynced(prisma, request.params.id);
      const body = chatRequestSchema.parse(request.body);
      try {
        const result = await chatService.postMessage({
          matchId: request.params.id,
          userId: request.authUser!.sub,
          userName: request.authUser!.name,
          text: body.text,
        });
        return reply.code(201).send(result);
      } catch (error) {
        if (error instanceof AppError && error.statusCode === 429) {
          const retryAfter = Number(error.details?.retryAfterSeconds ?? 1);
          reply.header('Retry-After', String(retryAfter));
        }
        throw error;
      }
    },
  );

  // Supporting endpoint: chat history hydration
  app.get<{ Params: { id: string } }>('/api/matches/:id/chat', async (request, reply) => {
    await ensureMatchSynced(prisma, request.params.id);
    const query = chatHistoryQuerySchema.parse(request.query);
    const messages = await chatService.getHistory(request.params.id, query.limit, query.before);
    return reply.code(200).send({ messages });
  });
};
