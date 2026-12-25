import { z } from 'zod';
import { chatMessageDtoSchema } from './chat.js';
import { ballDtoSchema, scorecardDtoSchema } from './match.js';
import { leaderboardEntryDtoSchema, predictionBucketSchema } from './predictions.js';

export const wsQuerySchema = z.object({
  matchId: z.string().trim().min(1),
  since: z.coerce.number().int().min(0).optional(),
  token: z.string().optional(),
});
export type WsQuery = z.infer<typeof wsQuerySchema>;

export const wsConnectedEventSchema = z.object({
  type: z.literal('connected'),
  matchId: z.string(),
  currentCycle: z.number().int().positive(),
  latestSeq: z.number().int().min(0),
  replayingFrom: z.number().int().min(0).nullable(),
  serverTime: z.string(),
});

export const wsBallEventSchema = z.object({
  type: z.literal('ball'),
  matchId: z.string(),
  cycle: z.number().int().positive(),
  seq: z.number().int().positive(),
  replayed: z.boolean(),
  ball: ballDtoSchema,
  scorecard: scorecardDtoSchema,
});

export const wsCommentaryEventSchema = z.object({
  type: z.literal('commentary'),
  matchId: z.string(),
  cycle: z.number().int().positive(),
  seq: z.number().int().positive(),
  commentary: z.string(),
  source: z.enum(['GEMINI', 'FALLBACK']),
});

export const wsReplayCompleteEventSchema = z.object({
  type: z.literal('replay_complete'),
  matchId: z.string(),
  lastReplayedSeq: z.number().int().min(0),
  count: z.number().int().min(0),
});

export const wsPredictionUpdateEventSchema = z.object({
  type: z.literal('prediction_update'),
  matchId: z.string(),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().positive(),
  status: z.enum(['LOCKED', 'SCORED']),
  actualRuns: z.number().int().min(0).optional(),
  actualBucket: predictionBucketSchema.optional(),
});

export const wsLeaderboardEventSchema = z.object({
  type: z.literal('leaderboard'),
  matchId: z.string(),
  cycle: z.number().int().positive(),
  leaderboard: z.array(leaderboardEntryDtoSchema),
});

export const wsChatEventSchema = z.object({
  type: z.literal('chat'),
  matchId: z.string(),
  message: chatMessageDtoSchema,
});

export const wsInningsSummaryEventSchema = z.object({
  type: z.literal('innings_summary'),
  matchId: z.string(),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  summaryText: z.string(),
  highlights: z.tuple([z.string(), z.string(), z.string()]),
});

export const wsMatchResetEventSchema = z.object({
  type: z.literal('match_reset'),
  matchId: z.string(),
  newCycle: z.number().int().positive(),
  startSeq: z.number().int().positive(),
  scorecard: scorecardDtoSchema,
});

export const wsPongEventSchema = z.object({
  type: z.literal('pong'),
  ts: z.number(),
});

export const wsErrorEventSchema = z.object({
  type: z.literal('error'),
  code: z.string(),
  message: z.string(),
});

export const wsServerEventSchema = z.discriminatedUnion('type', [
  wsConnectedEventSchema,
  wsBallEventSchema,
  wsCommentaryEventSchema,
  wsReplayCompleteEventSchema,
  wsPredictionUpdateEventSchema,
  wsLeaderboardEventSchema,
  wsChatEventSchema,
  wsInningsSummaryEventSchema,
  wsMatchResetEventSchema,
  wsPongEventSchema,
  wsErrorEventSchema,
]);
export type WsServerEvent = z.infer<typeof wsServerEventSchema>;

export const wsClientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping') }),
  z.object({ type: z.literal('resync'), since: z.number().int().min(0) }),
]);
export type WsClientMessage = z.infer<typeof wsClientMessageSchema>;
