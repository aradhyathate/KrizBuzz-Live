import type { ChatMessage, PrismaClient } from '@prisma/client';

export interface CreateChatMessageInput {
  matchId: string;
  userId: string;
  text: string;
  moderationScore?: number | null;
}

export function createChatRepository(prisma: PrismaClient) {
  return {
    create(input: CreateChatMessageInput): Promise<ChatMessage> {
      return prisma.chatMessage.create({
        data: {
          matchId: input.matchId,
          userId: input.userId,
          text: input.text,
          status: 'PUBLISHED',
          moderationScore: input.moderationScore ?? null,
        },
      });
    },

    getRecent(matchId: string, limit = 50, before?: Date) {
      return prisma.chatMessage.findMany({
        where: {
          matchId,
          status: 'PUBLISHED',
          ...(before ? { createdAt: { lt: before } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: {
          user: { select: { id: true, name: true } },
        },
      });
    },
  };
}
