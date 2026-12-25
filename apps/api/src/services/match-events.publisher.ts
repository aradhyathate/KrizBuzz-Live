import type { BallDto, ScorecardDto, WsServerEvent } from '@krikbuzz/contracts';
import type { Redis } from 'ioredis';
import { ensureConnected, getRedisPublisher } from '../plugins/redis.js';

export function getMatchChannel(matchId: string): string {
  return `krikbuzz:match:${matchId}:events`;
}

export function getMatchRecentBallsKey(matchId: string): string {
  return `krikbuzz:match:${matchId}:recent_balls`;
}

export type PublishedMatchEvent = WsServerEvent & {
  publishedAtMs?: number;
};

export async function publishMatchEvent(
  matchId: string,
  event: PublishedMatchEvent,
  redis?: Redis,
): Promise<void> {
  const client = await ensureConnected(redis ?? getRedisPublisher());
  const payload = JSON.stringify({
    ...event,
    publishedAtMs: event.publishedAtMs ?? Date.now(),
  });
  await client.publish(getMatchChannel(matchId), payload);
}

/**
 * Publishes a committed ball delivery AFTER the PostgreSQL transaction has succeeded.
 * Also maintains a bounded hot replay ring buffer (last 200 balls) in Redis.
 */
export async function publishCommittedBall(
  params: {
    matchId: string;
    cycle: number;
    seq: number;
    ball: BallDto;
    scorecard: ScorecardDto;
  },
  redis?: Redis,
): Promise<void> {
  const client = await ensureConnected(redis ?? getRedisPublisher());
  const publishedAtMs = Date.now();
  const event: PublishedMatchEvent = {
    type: 'ball',
    matchId: params.matchId,
    cycle: params.cycle,
    seq: params.seq,
    replayed: false,
    ball: params.ball,
    scorecard: params.scorecard,
    publishedAtMs,
  };
  const serialized = JSON.stringify(event);

  const recentKey = getMatchRecentBallsKey(params.matchId);
  const pipeline = client.pipeline();
  pipeline.zadd(recentKey, params.seq, serialized);
  pipeline.zremrangebyrank(recentKey, 0, -201);
  pipeline.expire(recentKey, 6 * 60 * 60);
  pipeline.publish(getMatchChannel(params.matchId), serialized);
  await pipeline.exec();
}

export async function publishMatchReset(
  params: {
    matchId: string;
    newCycle: number;
    startSeq: number;
    scorecard: ScorecardDto;
  },
  redis?: Redis,
): Promise<void> {
  await publishMatchEvent(
    params.matchId,
    {
      type: 'match_reset',
      matchId: params.matchId,
      newCycle: params.newCycle,
      startSeq: params.startSeq,
      scorecard: params.scorecard,
    },
    redis,
  );
}
