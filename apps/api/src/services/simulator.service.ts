import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';
import { createRedisLock } from '../lib/redis-lock.js';
import { buildCommentaryInputFromBall } from './ai-jobs.service.js';
import {
  publishCommittedBall,
  publishMatchEvent,
  publishMatchReset,
} from './match-events.publisher.js';
import { createPredictionService } from './prediction.service.js';
import { createPushService } from './push.service.js';
import { createScoringEngineService } from './scoring-engine.service.js';
import { enqueueCommentary, enqueueInningsSummary } from '../workers/ai.workers.js';

export const DEMO_MATCH_ID = 'demo';
export const DEFAULT_SIM_INTERVAL_MS = 2000;

export interface SimulatorHandle {
  start(): void;
  stop(): Promise<void>;
  isLeader(): boolean;
}

export function getSimulatorLockKey(matchId: string): string {
  return `krikbuzz:lock:sim:${matchId}`;
}

/**
 * Automatic leader-locked simulator for the always-live `demo` match.
 * Uses a Redis lease lock so multiple server instances never emit duplicate balls.
 */
export function createDemoSimulator(params: {
  prisma: PrismaClient;
  redis: Redis;
  matchId?: string;
  intervalMs?: number;
  lockTtlMs?: number;
  onLog?: (message: string, meta?: Record<string, unknown>) => void;
}): SimulatorHandle {
  const matchId = params.matchId ?? DEMO_MATCH_ID;
  const fallbackIntervalMs = params.intervalMs ?? DEFAULT_SIM_INTERVAL_MS;
  const lockTtlMs = params.lockTtlMs ?? 8000;
  const scoring = createScoringEngineService(params.prisma);
  const predictionService = createPredictionService(params.prisma);
  const pushService = createPushService(params.prisma, { redis: params.redis });
  const lock = createRedisLock(params.redis, getSimulatorLockKey(matchId), lockTtlMs);

  let timer: NodeJS.Timeout | null = null;
  let running = false;
  let leader = false;
  let stopped = false;

  async function tickOnce(): Promise<number> {
    try {
      if (params.redis.status === 'wait') {
        await params.redis.connect();
      }

      if (!leader) {
        leader = await lock.acquire();
        if (!leader) {
          return fallbackIntervalMs;
        }
        params.onLog?.('Acquired simulator leader lock', { matchId });
      } else {
        const renewed = await lock.renew();
        if (!renewed) {
          leader = false;
          params.onLog?.('Lost simulator leader lock; standing by', { matchId });
          return fallbackIntervalMs;
        }
      }

      const simState = await params.prisma.simulatorState.findUnique({ where: { matchId } });
      if (!simState || !simState.enabled || simState.isPaused) {
        return simState?.intervalMs ?? fallbackIntervalMs;
      }

      const result = await scoring.playNextDelivery(matchId);
      await params.prisma.simulatorState.update({
        where: { matchId },
        data: { lastTickAt: new Date() },
      });

      // Publish ONLY after PostgreSQL commit
      if (result.resetOccurred) {
        await publishMatchReset({
          matchId,
          newCycle: result.cycle,
          startSeq: result.seq,
          scorecard: result.scorecard,
        });
      }
      await publishCommittedBall({
        matchId,
        cycle: result.cycle,
        seq: result.seq,
        ball: result.ball,
        scorecard: result.scorecard,
      });

      // Fire-and-forget async BullMQ jobs (never blocks simulator tick or WS broadcast)
      void enqueueCommentary({
        matchId,
        cycle: result.cycle,
        seq: result.seq,
        input: buildCommentaryInputFromBall(result.ball, result.scorecard),
      });

      if (result.ball.isWicket) {
        void pushService.sendWicketNotifications({
          matchId,
          seq: result.seq,
          title: `WICKET! ${result.scorecard.battingTeam} ${result.scorecard.runs}/${result.scorecard.wickets}`,
          body: `${result.ball.striker.name} out (${result.ball.wicketType ?? 'OUT'}) off ${result.ball.bowler.name} at ${result.ball.overLabel}.`,
          url: `/matches/${encodeURIComponent(matchId)}`,
          tag: `wicket-${matchId}-${result.seq}`,
        });
      }

      if (result.inningsCompleted) {
        void enqueueInningsSummary({
          matchId,
          cycle: result.cycle,
          inningsNumber: result.ball.innings,
        });
      }

      if (result.ball.deliveryIndex === 1) {
        await publishMatchEvent(matchId, {
          type: 'prediction_update',
          matchId,
          cycle: result.cycle,
          innings: result.ball.innings,
          over: result.ball.over,
          status: 'LOCKED',
        });
      }

      if (result.overCompleted || result.inningsCompleted) {
        await predictionService.scoreAndBroadcastOver({
          matchId,
          cycle: result.cycle,
          inningsNumber: result.ball.innings,
          over: result.ball.over,
        });
      }

      params.onLog?.('Simulated ball', {
        matchId,
        seq: result.seq,
        cycle: result.cycle,
        event: result.ball.eventCode,
        overs: result.scorecard.overs,
        status: result.matchStatus,
      });

      return Math.max(500, Math.min(simState.intervalMs, 3000));
    } catch (error) {
      params.onLog?.('Simulator tick failed', {
        matchId,
        error: error instanceof Error ? error.message : String(error),
      });
      return fallbackIntervalMs;
    }
  }

  function scheduleNext(delayMs: number): void {
    if (stopped) return;
    timer = setTimeout(() => {
      void (async () => {
        if (running || stopped) return;
        running = true;
        try {
          const nextDelay = await tickOnce();
          scheduleNext(nextDelay);
        } finally {
          running = false;
        }
      })();
    }, delayMs);
    timer.unref();
  }

  return {
    start(): void {
      if (timer || stopped) return;
      stopped = false;
      scheduleNext(250);
    },

    async stop(): Promise<void> {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (leader) {
        leader = false;
        try {
          await lock.release();
        } catch {
          // Ignore Redis shutdown errors
        }
      }
    },

    isLeader(): boolean {
      return leader;
    },
  };
}
