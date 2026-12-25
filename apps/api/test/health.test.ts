import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';

describe('API Phase 1 foundation', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns exact {"status":"ok"} on GET /api/health', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/health',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('rejects invalid environment configuration', () => {
    expect(() =>
      parseEnv({
        DATABASE_URL: '',
        REDIS_URL: 'redis://localhost:6379',
        JWT_SECRET: 'too_short',
      }),
    ).toThrow(/Invalid environment configuration/);
  });
});
