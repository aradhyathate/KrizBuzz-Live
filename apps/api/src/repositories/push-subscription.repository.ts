import type { PrismaClient, PushSubscription } from '@prisma/client';

export interface UpsertPushSubscriptionInput {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  matchId?: string | null;
  userAgent?: string | null;
}

export function createPushSubscriptionRepository(prisma: PrismaClient) {
  return {
    upsert(input: UpsertPushSubscriptionInput): Promise<PushSubscription> {
      return prisma.pushSubscription.upsert({
        where: { endpoint: input.endpoint },
        update: {
          userId: input.userId,
          p256dh: input.p256dh,
          auth: input.auth,
          matchId: input.matchId ?? null,
          userAgent: input.userAgent ?? null,
          failureCount: 0,
        },
        create: {
          userId: input.userId,
          endpoint: input.endpoint,
          p256dh: input.p256dh,
          auth: input.auth,
          matchId: input.matchId ?? null,
          userAgent: input.userAgent ?? null,
        },
      });
    },

    listForMatch(matchId: string): Promise<PushSubscription[]> {
      return prisma.pushSubscription.findMany({
        where: {
          OR: [{ matchId }, { matchId: null }],
        },
      });
    },

    deleteByEndpoint(endpoint: string) {
      return prisma.pushSubscription.deleteMany({
        where: { endpoint },
      });
    },

    recordSuccess(id: string): Promise<PushSubscription> {
      return prisma.pushSubscription.update({
        where: { id },
        data: { failureCount: 0, lastSuccessAt: new Date() },
      });
    },

    recordFailure(id: string): Promise<PushSubscription> {
      return prisma.pushSubscription.update({
        where: { id },
        data: { failureCount: { increment: 1 } },
      });
    },
  };
}
