import { z } from 'zod';

export const predictionBucketSchema = z.enum(['0-5', '6-10', '11+']);
export type PredictionBucket = z.infer<typeof predictionBucketSchema>;

export const predictionStatusSchema = z.enum(['OPEN', 'LOCKED', 'SCORED']);
export type PredictionStatus = z.infer<typeof predictionStatusSchema>;

export const submitPredictionRequestSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1).max(50),
  bucket: predictionBucketSchema,
});
export type SubmitPredictionRequest = z.infer<typeof submitPredictionRequestSchema>;

export const predictionDtoSchema = z.object({
  id: z.string(),
  matchId: z.string(),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().positive(),
  bucket: predictionBucketSchema,
  status: predictionStatusSchema,
  points: z.number().int().min(0).max(10).nullable(),
  actualRuns: z.number().int().min(0).nullable(),
  actualBucket: predictionBucketSchema.nullable(),
  createdAt: z.string(),
});
export type PredictionDto = z.infer<typeof predictionDtoSchema>;

export const predictionResponseSchema = z.object({
  prediction: predictionDtoSchema,
});
export type PredictionResponse = z.infer<typeof predictionResponseSchema>;

export const leaderboardEntryDtoSchema = z.object({
  rank: z.number().int().positive(),
  userId: z.string(),
  name: z.string(),
  points: z.number().int().min(0),
  exactHits: z.number().int().min(0),
  adjacentHits: z.number().int().min(0),
  totalPredictions: z.number().int().min(0).optional(),
  currentStreak: z.number().int().min(0).optional(),
});
export type LeaderboardEntryDto = z.infer<typeof leaderboardEntryDtoSchema>;

export const leaderboardResponseSchema = z.object({
  matchId: z.string(),
  cycle: z.number().int().positive(),
  leaderboard: z.array(leaderboardEntryDtoSchema),
});
export type LeaderboardResponse = z.infer<typeof leaderboardResponseSchema>;
