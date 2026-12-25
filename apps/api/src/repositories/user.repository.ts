import type { PrismaClient, Role, User } from '@prisma/client';

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  name: string;
  role?: Role;
}

export function createUserRepository(prisma: PrismaClient) {
  return {
    findById(id: string): Promise<User | null> {
      return prisma.user.findUnique({ where: { id } });
    },

    findByEmail(email: string): Promise<User | null> {
      return prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    },

    create(input: CreateUserInput): Promise<User> {
      return prisma.user.create({
        data: {
          email: input.email.trim().toLowerCase(),
          passwordHash: input.passwordHash,
          name: input.name.trim(),
          role: input.role ?? 'FAN',
        },
      });
    },

    upsertByEmail(input: CreateUserInput): Promise<User> {
      const normalized = input.email.trim().toLowerCase();
      return prisma.user.upsert({
        where: { email: normalized },
        update: {
          name: input.name.trim(),
          passwordHash: input.passwordHash,
          role: input.role ?? 'FAN',
        },
        create: {
          email: normalized,
          passwordHash: input.passwordHash,
          name: input.name.trim(),
          role: input.role ?? 'FAN',
        },
      });
    },
  };
}
