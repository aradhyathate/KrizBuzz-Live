import type { Role } from '@krikbuzz/contracts';
import { SignJWT, jwtVerify } from 'jose';
import { getEnv } from '../config/env.js';

const JWT_ISSUER = 'krikbuzz-live';
const JWT_AUDIENCE = 'krikbuzz-clients';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: Role;
}

function getSecretKey(): Uint8Array {
  return new TextEncoder().encode(getEnv().JWT_SECRET);
}

export async function signAccessToken(
  payload: AccessTokenPayload,
  expiresInOverride?: string,
): Promise<string> {
  const env = getEnv();
  return new SignJWT({
    email: payload.email,
    name: payload.name,
    role: payload.role,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(payload.sub)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(expiresInOverride ?? env.JWT_EXPIRES_IN)
    .sign(getSecretKey());
}

export async function verifyAccessToken(token: string): Promise<AccessTokenPayload> {
  const { payload } = await jwtVerify(token, getSecretKey(), {
    algorithms: ['HS256'],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });

  if (
    typeof payload.sub !== 'string' ||
    typeof payload.email !== 'string' ||
    typeof payload.name !== 'string' ||
    (payload.role !== 'fan' && payload.role !== 'admin')
  ) {
    throw new Error('Malformed token claims');
  }

  return {
    sub: payload.sub,
    email: payload.email,
    name: payload.name,
    role: payload.role,
  };
}
