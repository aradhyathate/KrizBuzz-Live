import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { getEnv } from './config/env.js';
import { registerErrorHandler } from './plugins/error-handler.js';
import { askRoutes } from './routes/ask.js';
import { authRoutes } from './routes/auth.js';
import { chatRoutes } from './routes/chat.js';
import { healthRoutes } from './routes/health.js';
import { liveScoresRoutes } from './routes/live-scores.js';
import { matchesRoutes } from './routes/matches.js';
import { predictionRoutes } from './routes/predictions.js';
import { pushRoutes } from './routes/push.js';
import { simulateRoutes } from './routes/simulate.js';

export async function buildApp(): Promise<FastifyInstance> {
  const env = getEnv();

  const app = Fastify({
    logger: env.NODE_ENV !== 'test',
  });

  registerErrorHandler(app);

  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
    credentials: true,
  });

  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(matchesRoutes);
  await app.register(liveScoresRoutes);
  await app.register(predictionRoutes);
  await app.register(chatRoutes);
  await app.register(askRoutes);
  await app.register(pushRoutes);
  await app.register(simulateRoutes);

  return app;
}
