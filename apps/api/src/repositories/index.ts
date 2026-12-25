import type { PrismaClient } from '@prisma/client';
import { createBallRepository } from './ball.repository.js';
import { createChatRepository } from './chat.repository.js';
import { createCommentaryRepository } from './commentary.repository.js';
import { createMatchRepository } from './match.repository.js';
import { createPredictionRepository } from './prediction.repository.js';
import { createPushSubscriptionRepository } from './push-subscription.repository.js';
import { createSummaryRepository } from './summary.repository.js';
import { createUserRepository } from './user.repository.js';

export function createRepositories(prisma: PrismaClient) {
  return {
    users: createUserRepository(prisma),
    matches: createMatchRepository(prisma),
    balls: createBallRepository(prisma),
    predictions: createPredictionRepository(prisma),
    chat: createChatRepository(prisma),
    commentaries: createCommentaryRepository(prisma),
    summaries: createSummaryRepository(prisma),
    pushSubscriptions: createPushSubscriptionRepository(prisma),
  };
}

export type Repositories = ReturnType<typeof createRepositories>;

export {
  createBallRepository,
  createChatRepository,
  createCommentaryRepository,
  createMatchRepository,
  createPredictionRepository,
  createPushSubscriptionRepository,
  createSummaryRepository,
  createUserRepository,
};
