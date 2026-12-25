import type { FastifyPluginAsync } from 'fastify';
import { pingDatabase } from '../db/prisma.js';
import { pingRedis } from '../plugins/redis.js';

export const healthRoutes: FastifyPluginAsync = async (app) => {
  // Required contract: GET /api/health -> { "status": "ok" }
  app.get('/api/health', async (_request, reply) => {
    return reply.code(200).send({ status: 'ok' });
  });

  // Supporting readiness probe verifying PostgreSQL and Redis connectivity
  app.get('/api/health/ready', async (_request, reply) => {
    const [database, redis] = await Promise.all([pingDatabase(), pingRedis()]);
    const ready = database && redis;
    return reply.code(ready ? 200 : 503).send({
      status: ready ? 'ready' : 'degraded',
      dependencies: {
        database: database ? 'up' : 'down',
        redis: redis ? 'up' : 'down',
      },
    });
  });
};
