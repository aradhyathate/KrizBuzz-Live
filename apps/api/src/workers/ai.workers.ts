import type { PrismaClient } from '@prisma/client';
import { type Queue, Worker } from 'bullmq';
import { getBullMqConnectionOptions } from '../plugins/redis.js';
import { createQueue, QUEUE_NAMES } from '../queues/queues.js';
import {
  type CommentaryJobPayload,
  type InningsSummaryJobPayload,
  processCommentaryJob,
  processInningsSummaryJob,
} from '../services/ai-jobs.service.js';

let commentaryQueue: Queue<CommentaryJobPayload> | null = null;
let summaryQueue: Queue<InningsSummaryJobPayload> | null = null;

export function getCommentaryQueue(): Queue<CommentaryJobPayload> {
  if (!commentaryQueue) {
    commentaryQueue = createQueue(QUEUE_NAMES.AI_COMMENTARY) as Queue<CommentaryJobPayload>;
  }
  return commentaryQueue;
}

export function getSummaryQueue(): Queue<InningsSummaryJobPayload> {
  if (!summaryQueue) {
    summaryQueue = createQueue(QUEUE_NAMES.AI_INNINGS_SUMMARY) as Queue<InningsSummaryJobPayload>;
  }
  return summaryQueue;
}

/**
 * Non-blocking fire-and-forget enqueue so AI commentary never delays ball broadcast.
 */
export async function enqueueCommentary(payload: CommentaryJobPayload): Promise<void> {
  try {
    await getCommentaryQueue().add('generate-commentary', payload, {
      jobId: `commentary-${payload.matchId}-${payload.seq}`,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    });
  } catch (error) {
    console.warn('Failed to enqueue commentary job (non-fatal):', error);
  }
}

export async function enqueueInningsSummary(payload: InningsSummaryJobPayload): Promise<void> {
  try {
    await getSummaryQueue().add('generate-summary', payload, {
      jobId: `summary-${payload.matchId}-${payload.cycle}-${payload.inningsNumber}`,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1500 },
    });
  } catch (error) {
    console.warn('Failed to enqueue innings summary job (non-fatal):', error);
  }
}

export interface AiWorkersHandle {
  close(): Promise<void>;
}

export function startAiWorkers(
  prisma: PrismaClient,
  onLog?: (message: string, meta?: Record<string, unknown>) => void,
): AiWorkersHandle {
  const connection = getBullMqConnectionOptions();

  const commentaryWorker = new Worker<CommentaryJobPayload>(
    QUEUE_NAMES.AI_COMMENTARY,
    async (job) => {
      const res = await processCommentaryJob(prisma, job.data);
      onLog?.('Commentary generated', {
        matchId: job.data.matchId,
        seq: job.data.seq,
        source: res.source,
      });
    },
    { connection, concurrency: 5 },
  );

  const summaryWorker = new Worker<InningsSummaryJobPayload>(
    QUEUE_NAMES.AI_INNINGS_SUMMARY,
    async (job) => {
      const res = await processInningsSummaryJob(prisma, job.data);
      onLog?.('Innings summary generated', {
        matchId: job.data.matchId,
        cycle: job.data.cycle,
        innings: job.data.inningsNumber,
        provider: res?.provider ?? 'SKIPPED',
      });
    },
    { connection, concurrency: 2 },
  );

  commentaryWorker.on('failed', (job, err) => {
    onLog?.('Commentary job failed', { jobId: job?.id, error: err.message });
  });
  summaryWorker.on('failed', (job, err) => {
    onLog?.('Innings summary job failed', { jobId: job?.id, error: err.message });
  });

  return {
    async close(): Promise<void> {
      await Promise.all([commentaryWorker.close(), summaryWorker.close()]);
    },
  };
}

export async function closeAiQueues(): Promise<void> {
  const queues = [commentaryQueue, summaryQueue];
  commentaryQueue = null;
  summaryQueue = null;
  await Promise.all(queues.filter(Boolean).map((q) => q!.close()));
}
