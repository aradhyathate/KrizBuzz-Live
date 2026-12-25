import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';
import * as webpush from 'web-push';
import { getEnv } from '../config/env.js';
import { ensureConnected, getRedis } from '../plugins/redis.js';
import { createPushSubscriptionRepository } from '../repositories/push-subscription.repository.js';

export interface WicketPushPayload {
  matchId: string;
  seq: number;
  title: string;
  body: string;
  url: string;
  tag: string;
}

export type PushSenderFn = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
) => Promise<unknown>;

export function isPushConfigured(): boolean {
  const env = getEnv();
  return Boolean(
    env.VAPID_PUBLIC_KEY &&
    env.VAPID_PUBLIC_KEY.trim().length > 0 &&
    env.VAPID_PRIVATE_KEY &&
    env.VAPID_PRIVATE_KEY.trim().length > 0,
  );
}

let vapidInitialized = false;
function ensureVapidConfigured(): boolean {
  if (!isPushConfigured()) return false;
  if (!vapidInitialized) {
    const env = getEnv();
    webpush.setVapidDetails(
      env.VAPID_SUBJECT || 'mailto:dev@krikbuzz.local',
      env.VAPID_PUBLIC_KEY.trim(),
      env.VAPID_PRIVATE_KEY.trim(),
    );
    vapidInitialized = true;
  }
  return true;
}

export function createPushService(
  prisma: PrismaClient,
  deps?: {
    redis?: Redis;
    sender?: PushSenderFn;
  },
) {
  const repo = createPushSubscriptionRepository(prisma);

  async function sendWicketNotifications(payload: WicketPushPayload): Promise<{
    sent: number;
    pruned: number;
    skippedDuplicate: boolean;
    skippedUnconfigured: boolean;
  }> {
    if (!deps?.sender && !ensureVapidConfigured()) {
      return { sent: 0, pruned: 0, skippedDuplicate: false, skippedUnconfigured: true };
    }

    // Duplicate prevention: atomic Redis NX key per (matchId, seq)
    const redis = await ensureConnected(deps?.redis ?? getRedis());
    const dedupKey = `krikbuzz:push:wicket:${payload.matchId}:${payload.seq}`;
    const claimed = await redis.set(dedupKey, '1', 'EX', 86_400, 'NX');
    if (claimed !== 'OK') {
      return { sent: 0, pruned: 0, skippedDuplicate: true, skippedUnconfigured: false };
    }

    const subscriptions = await repo.listForMatch(payload.matchId);
    if (subscriptions.length === 0) {
      return { sent: 0, pruned: 0, skippedDuplicate: false, skippedUnconfigured: false };
    }

    const sender: PushSenderFn =
      deps?.sender ?? ((sub, body) => webpush.sendNotification(sub, body));
    const serialized = JSON.stringify(payload);

    let sent = 0;
    let pruned = 0;

    await Promise.allSettled(
      subscriptions.map(async (sub) => {
        try {
          await sender(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            serialized,
          );
          sent += 1;
          await repo.recordSuccess(sub.id);
        } catch (err) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await repo.deleteByEndpoint(sub.endpoint);
            pruned += 1;
          } else {
            await repo.recordFailure(sub.id);
          }
        }
      }),
    );

    return { sent, pruned, skippedDuplicate: false, skippedUnconfigured: false };
  }

  return {
    sendWicketNotifications,
  };
}
