import type { Role } from '@krikbuzz/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../lib/errors.js';
import { type AccessTokenPayload, verifyAccessToken } from '../lib/jwt.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AccessTokenPayload;
  }
}

export function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) return null;
  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer' || !parts[1]) {
    return null;
  }
  return parts[1];
}

export async function requireAuth(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const token = extractBearerToken(request.headers.authorization);
  if (!token) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing or malformed Bearer authorization token.');
  }

  try {
    request.authUser = await verifyAccessToken(token);
  } catch {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token.');
  }
}

export function requireRole(...allowedRoles: Role[]) {
  return async function roleGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!request.authUser) {
      await requireAuth(request, reply);
    }
    const role = request.authUser?.role;
    if (!role || !allowedRoles.includes(role)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
    }
  };
}
