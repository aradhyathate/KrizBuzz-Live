import type { ChatMessageDto } from '@krikbuzz/contracts';
import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';
import { AppError } from '../lib/errors.js';
import { checkChatRateLimit } from '../lib/rate-limit.js';
import { getRedis } from '../plugins/redis.js';
import { createChatRepository } from '../repositories/chat.repository.js';
import { publishMatchEvent } from './match-events.publisher.js';
import { createModerationService } from './moderation.service.js';

function sanitizeChatText(raw: string): string {
  // Strip ASCII control characters (except spaces) and collapse excessive whitespace
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += raw[i];
    }
  }
  return out.trim();
}

export function createChatService(
  prisma: PrismaClient,
  deps?: {
    redis?: Redis;
    moderationFailMode?: 'open' | 'closed';
  },
) {
  const chatRepo = createChatRepository(prisma);
  const moderation = createModerationService(prisma, {
    failMode: deps?.moderationFailMode,
  });

  async function postMessage(params: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<{ message: ChatMessageDto; retryAfterSeconds?: number }> {
    const cleaned = sanitizeChatText(params.text);
    if (cleaned.length < 1 || cleaned.length > 500) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Message must be between 1 and 500 characters.');
    }

    const match = await prisma.match.findUnique({
      where: { id: params.matchId },
      select: { id: true },
    });
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${params.matchId}" was not found.`);
    }

    // Shared Redis sliding-window rate limit: 5 messages per user per 10 seconds
    const redis = deps?.redis ?? getRedis();
    const rate = await checkChatRateLimit(redis, params.matchId, params.userId);
    if (!rate.allowed) {
      throw new AppError(
        429,
        'RATE_LIMIT_EXCEEDED',
        'You are sending messages too quickly. Limit is 5 messages per 10 seconds.',
        { retryAfterSeconds: rate.retryAfterSeconds },
      );
    }

    // AI moderation runs synchronously BEFORE persistence and broadcast
    const verdict = await moderation.moderateAndAudit({
      matchId: params.matchId,
      userId: params.userId,
      text: cleaned,
    });

    if (!verdict.allowed) {
      throw new AppError(
        422,
        'MESSAGE_BLOCKED',
        verdict.reason ?? 'Your message violates community guidelines.',
        { category: verdict.category },
      );
    }

    // Persist approved message first, then publish over Redis Pub/Sub
    const saved = await chatRepo.create({
      matchId: params.matchId,
      userId: params.userId,
      text: cleaned,
      moderationScore: verdict.confidence,
    });

    const dto: ChatMessageDto = {
      id: saved.id,
      matchId: saved.matchId,
      userId: saved.userId,
      userName: params.userName,
      text: saved.text,
      createdAt: saved.createdAt.toISOString(),
    };

    await publishMatchEvent(params.matchId, {
      type: 'chat',
      matchId: params.matchId,
      message: dto,
    });

    return { message: dto };
  }

  async function getHistory(
    matchId: string,
    limit = 50,
    before?: string,
  ): Promise<ChatMessageDto[]> {
    const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }

    const rows = await chatRepo.getRecent(matchId, limit, before ? new Date(before) : undefined);
    return rows.reverse().map((row) => ({
      id: row.id,
      matchId: row.matchId,
      userId: row.userId,
      userName: row.user.name,
      text: row.text,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  return {
    postMessage,
    getHistory,
  };
}
