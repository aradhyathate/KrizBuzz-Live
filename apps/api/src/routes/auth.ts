import { loginRequestSchema, signupRequestSchema } from '@krikbuzz/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { getPrisma } from '../db/prisma.js';
import { requireAuth } from '../plugins/auth.js';
import { createAuthService } from '../services/auth.service.js';

export const authRoutes: FastifyPluginAsync = async (app) => {
  const authService = createAuthService(getPrisma());

  // Required contract: POST /api/auth/signup { email, password, name } -> { token, user }
  app.post('/api/auth/signup', async (request, reply) => {
    const input = signupRequestSchema.parse(request.body);
    const result = await authService.signup(input);
    return reply.code(201).send(result);
  });

  // Required contract: POST /api/auth/login { email, password } -> { token, user }
  app.post('/api/auth/login', async (request, reply) => {
    const input = loginRequestSchema.parse(request.body);
    const result = await authService.login(input);
    return reply.code(200).send(result);
  });

  // Supporting endpoint: session hydration
  app.get('/api/auth/me', { preHandler: [requireAuth] }, async (request, reply) => {
    const user = await authService.getProfile(request.authUser!.sub);
    return reply.code(200).send({ user });
  });
};
