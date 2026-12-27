import { z } from 'zod';

export const liveScoreFormatSchema = z.enum(['TEST', 'ODI', 'T20', 'OTHER']);
export type LiveScoreFormat = z.infer<typeof liveScoreFormatSchema>;

export const liveScoreCategorySchema = z.enum(['MEN', 'WOMEN']);
export type LiveScoreCategory = z.infer<typeof liveScoreCategorySchema>;

export const liveScoreStateSchema = z.enum(['LIVE', 'UPCOMING', 'RESULT']);
export type LiveScoreState = z.infer<typeof liveScoreStateSchema>;

export const liveScoreInningsSchema = z.object({
  inning: z.string(),
  runs: z.number().int().nonnegative(),
  wickets: z.number().int().nonnegative(),
  overs: z.number().nonnegative(),
  rawText: z.string().optional(),
});
export type LiveScoreInningsDto = z.infer<typeof liveScoreInningsSchema>;

export const liveScoreTeamInfoSchema = z.object({
  name: z.string(),
  shortName: z.string(),
  img: z.string().nullable(),
});
export type LiveScoreTeamInfoDto = z.infer<typeof liveScoreTeamInfoSchema>;

export const liveScoreMatchSchema = z.object({
  id: z.string(),
  name: z.string(),
  series: z.string().nullable().optional(),
  format: liveScoreFormatSchema,
  category: liveScoreCategorySchema,
  matchState: liveScoreStateSchema,
  isInternational: z.boolean(),
  status: z.string(),
  venue: z.string(),
  dateTimeGMT: z.string().nullable(),
  teams: z.array(z.string()),
  teamInfo: z.array(liveScoreTeamInfoSchema),
  scores: z.array(liveScoreInningsSchema),
  isLive: z.boolean(),
  isEnded: z.boolean(),
});
export type LiveScoreMatchDto = z.infer<typeof liveScoreMatchSchema>;

export const liveScoresResponseSchema = z.object({
  enabled: z.boolean(),
  provider: z.literal('cricketdata'),
  sourceEndpoint: z.enum(['cricScore', 'currentMatches']).optional(),
  cached: z.boolean(),
  stale: z.boolean(),
  updatedAt: z.string().nullable(),
  hitsUsedToday: z.number().int().nonnegative().nullable(),
  hitsLimit: z.number().int().nonnegative().nullable(),
  error: z.string().nullable().optional(),
  matches: z.array(liveScoreMatchSchema),
});
export type LiveScoresResponse = z.infer<typeof liveScoresResponseSchema>;
