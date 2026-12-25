import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { getPrisma } from '../db/prisma.js';
import { requireAuth } from '../plugins/auth.js';
import { createPushSubscriptionRepository } from '../repositories/push-subscription.repository.js';
import { isPushConfigured } from '../services/push.service.js';

const subscribeBodySchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(10),
    auth: z.string().min(8),
  }),
  matchId: z.string().trim().min(1).optional().nullable(),
});

const unsubscribeBodySchema = z.object({
  endpoint: z.string().url(),
});

export const pushRoutes: FastifyPluginAsync = async (app) => {
  const repo = createPushSubscriptionRepository(getPrisma());

  app.get('/api/push/vapid-public-key', async (_request, reply) => {
    const enabled = isPushConfigured();
    return reply.code(200).send({
      enabled,
      publicKey: enabled ? getEnv().VAPID_PUBLIC_KEY.trim() : null,
    });
  });

  app.post('/api/push/subscribe', { preHandler: [requireAuth] }, async (request, reply) => {
    const body = subscribeBodySchema.parse(request.body);
    const saved = await repo.upsert({
      userId: request.authUser!.sub,
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      matchId: body.matchId ?? null,
      userAgent:
        typeof request.headers['user-agent'] === 'string'
          ? request.headers['user-agent'].slice(0, 200)
          : null,
    });
    return reply.code(201).send({ id: saved.id, endpoint: saved.endpoint });
  });

  app.delete('/api/push/subscribe', { preHandler: [requireAuth] }, async (request, reply) => {
    const body = unsubscribeBodySchema.parse(request.body);
    await repo.deleteByEndpoint(body.endpoint);
    return reply.code(200).send({ removed: true });
  });
};
