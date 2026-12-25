import { Queue } from 'bullmq';
import { getBullMqConnectionOptions } from '../plugins/redis.js';

export const QUEUE_NAMES = {
  MATCH_SIMULATOR: 'match-simulator',
  AI_COMMENTARY: 'ai-commentary',
  AI_INNINGS_SUMMARY: 'ai-innings-summary',
  PREDICTION_SCORING: 'prediction-scoring',
  PUSH_NOTIFICATIONS: 'push-notifications',
  MAINTENANCE: 'maintenance',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export function createQueue(name: QueueName): Queue {
  return new Queue(name, {
    connection: getBullMqConnectionOptions(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { count: 200 },
      removeOnFail: { count: 500 },
    },
  });
}
