import type { AuthResponse, LoginRequest, Role, SignupRequest, UserDto } from '@krikbuzz/contracts';
import type { PrismaClient, Role as PrismaRole, User } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { AppError } from '../lib/errors.js';
import { signAccessToken } from '../lib/jwt.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { createUserRepository } from '../repositories/user.repository.js';

function mapRole(role: PrismaRole): Role {
  return role === 'ADMIN' ? 'admin' : 'fan';
}

export function toUserDto(user: User): UserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: mapRole(user.role),
    createdAt: user.createdAt.toISOString(),
  };
}

export function createAuthService(prisma: PrismaClient) {
  const users = createUserRepository(prisma);

  return {
    async signup(input: SignupRequest): Promise<AuthResponse> {
      const normalizedEmail = input.email.trim().toLowerCase();
      const existing = await users.findByEmail(normalizedEmail);
      if (existing) {
        throw new AppError(
          409,
          'EMAIL_ALREADY_EXISTS',
          'An account with this email already exists.',
        );
      }

      const passwordHash = await hashPassword(input.password);

      let user: User;
      try {
        // Public signup ALWAYS assigns FAN — prevents any role escalation.
        user = await users.create({
          email: normalizedEmail,
          passwordHash,
          name: input.name,
          role: 'FAN',
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw new AppError(
            409,
            'EMAIL_ALREADY_EXISTS',
            'An account with this email already exists.',
          );
        }
        throw err;
      }

      const dto = toUserDto(user);
      const token = await signAccessToken({
        sub: dto.id,
        email: dto.email,
        name: dto.name,
        role: dto.role,
      });

      return { token, user: dto };
    },

    async login(input: LoginRequest): Promise<AuthResponse> {
      const normalizedEmail = input.email.trim().toLowerCase();
      const user = await users.findByEmail(normalizedEmail);

      if (!user) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      const valid = await verifyPassword(user.passwordHash, input.password);
      if (!valid) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      const dto = toUserDto(user);
      const token = await signAccessToken({
        sub: dto.id,
        email: dto.email,
        name: dto.name,
        role: dto.role,
      });

      return { token, user: dto };
    },

    async getProfile(userId: string): Promise<UserDto> {
      const user = await users.findById(userId);
      if (!user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Account no longer exists.');
      }
      return toUserDto(user);
    },
  };
}
