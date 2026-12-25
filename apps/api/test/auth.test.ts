import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { signAccessToken } from '../src/lib/jwt.js';
import { requireRole } from '../src/plugins/auth.js';

const prisma = new PrismaClient();
const runId = Date.now();
const fanEmail = `auth-test-fan-${runId}@krikbuzz.local`;
const adminAttemptEmail = `auth-test-escalate-${runId}@krikbuzz.local`;
const password = 'StrongTestPassword123!';

describe('Phase 3 authentication and role authorization', () => {
  let app: FastifyInstance;
  let fanToken = '';
  let fanUserId = '';

  beforeAll(async () => {
    app = await buildApp();
    // Register test-only RBAC probe routes before app.ready()
    app.get('/api/test/admin-only', { preHandler: [requireRole('admin')] }, async (req) => ({
      ok: true,
      role: req.authUser?.role,
    }));
    await app.ready();
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: {
        email: { in: [fanEmail, adminAttemptEmail] },
      },
    });
    await app.close();
    await prisma.$disconnect();
  });

  it('signs up a new fan, returns token + safe user DTO without passwordHash', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: {
        email: `  ${fanEmail.toUpperCase()}  `,
        password,
        name: '  Aarav Fan  ',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(typeof body.token).toBe('string');
    expect(body.user.email).toBe(fanEmail);
    expect(body.user.name).toBe('Aarav Fan');
    expect(body.user.role).toBe('fan');
    expect('passwordHash' in body.user).toBe(false);
    expect('password' in body.user).toBe(false);

    fanToken = body.token;
    fanUserId = body.user.id;
  });

  it('ignores client-supplied role:"admin" on signup (prevents role escalation)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: {
        email: adminAttemptEmail,
        password,
        name: 'Would-be Admin',
        role: 'admin',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.user.role).toBe('fan');

    const stored = await prisma.user.findUnique({ where: { email: adminAttemptEmail } });
    expect(stored?.role).toBe('FAN');
    expect(stored?.passwordHash.startsWith('$argon2id$')).toBe(true);
  });

  it('rejects duplicate email signup with 409 EMAIL_ALREADY_EXISTS', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: {
        email: fanEmail,
        password,
        name: 'Duplicate Fan',
      },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('rejects weak/invalid signup payloads with 400 VALIDATION_ERROR', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: {
        email: 'not-an-email',
        password: 'short',
        name: 'A',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('VALIDATION_ERROR');
  });

  it('logs in with valid credentials and omits passwordHash', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: fanEmail.toUpperCase(),
        password,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(typeof body.token).toBe('string');
    expect(body.user.id).toBe(fanUserId);
    expect(body.user.role).toBe('fan');
    expect('passwordHash' in body.user).toBe(false);
  });

  it('returns identical 401 INVALID_CREDENTIALS for wrong password and unknown email', async () => {
    const wrongPass = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: fanEmail, password: 'WrongPassword999!' },
    });
    const unknownUser = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: `nobody-${runId}@krikbuzz.local`, password },
    });

    expect(wrongPass.statusCode).toBe(401);
    expect(unknownUser.statusCode).toBe(401);
    expect(wrongPass.json().error).toBe('INVALID_CREDENTIALS');
    expect(unknownUser.json().error).toBe('INVALID_CREDENTIALS');
    expect(wrongPass.json().message).toBe(unknownUser.json().message);
  });

  it('authenticates GET /api/auth/me with Bearer token and rejects missing/malformed tokens', async () => {
    const missing = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(missing.statusCode).toBe(401);

    const malformed = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: 'Basic abc123' },
    });
    expect(malformed.statusCode).toBe(401);

    const ok = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.email).toBe(fanEmail);
    expect('passwordHash' in ok.json().user).toBe(false);
  });

  it('rejects expired JWT tokens with 401 UNAUTHORIZED', async () => {
    const expiredToken = await signAccessToken(
      { sub: fanUserId, email: fanEmail, name: 'Aarav Fan', role: 'fan' },
      '-10s',
    );

    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${expiredToken}` },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('UNAUTHORIZED');
  });

  it('enforces admin role via requireRole middleware (401 unauth, 403 fan, 200 admin)', async () => {
    const unauth = await app.inject({ method: 'GET', url: '/api/test/admin-only' });
    expect(unauth.statusCode).toBe(401);

    const fanAttempt = await app.inject({
      method: 'GET',
      url: '/api/test/admin-only',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(fanAttempt.statusCode).toBe(403);
    expect(fanAttempt.json().error).toBe('FORBIDDEN');

    const adminEmail = process.env.SEED_ADMIN_EMAIL;
    const adminPassword = process.env.SEED_ADMIN_PASSWORD;
    if (adminEmail && adminPassword) {
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: adminEmail, password: adminPassword },
      });
      expect(loginRes.statusCode).toBe(200);
      const adminToken = loginRes.json().token as string;
      expect(loginRes.json().user.role).toBe('admin');

      const adminOk = await app.inject({
        method: 'GET',
        url: '/api/test/admin-only',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(adminOk.statusCode).toBe(200);
      expect(adminOk.json()).toEqual({ ok: true, role: 'admin' });
    }
  });
});
