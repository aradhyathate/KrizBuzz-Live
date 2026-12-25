import { z } from 'zod';

export const matchStatusSchema = z.enum(['UPCOMING', 'LIVE', 'INNINGS_BREAK', 'COMPLETED']);
export type MatchStatus = z.infer<typeof matchStatusSchema>;

export const extraTypeSchema = z.enum(['NONE', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE']);
export type ExtraType = z.infer<typeof extraTypeSchema>;

export const wicketTypeSchema = z.enum([
  'BOWLED',
  'CAUGHT',
  'LBW',
  'RUN_OUT',
  'STUMPED',
  'HIT_WICKET',
]);
export type WicketType = z.infer<typeof wicketTypeSchema>;

export const commentaryStatusSchema = z.enum(['PENDING', 'READY', 'FAILED']);
export type CommentaryStatus = z.infer<typeof commentaryStatusSchema>;

export const playerRefSchema = z.object({
  id: z.string(),
  name: z.string(),
});
export type PlayerRef = z.infer<typeof playerRefSchema>;

export const scorecardDtoSchema = z.object({
  inningsNumber: z.union([z.literal(1), z.literal(2)]),
  battingTeam: z.string(),
  bowlingTeam: z.string(),
  runs: z.number().int().min(0),
  wickets: z.number().int().min(0).max(10),
  legalBalls: z.number().int().min(0),
  overs: z.string(),
  runRate: z.number().min(0),
  extras: z.number().int().min(0),
  targetRuns: z.number().int().min(1).nullable(),
  requiredRunRate: z.number().min(0).nullable().optional(),
});
export type ScorecardDto = z.infer<typeof scorecardDtoSchema>;

export const ballDtoSchema = z.object({
  seq: z.number().int().positive(),
  cycle: z.number().int().positive(),
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().positive(),
  ballInOver: z.number().int().min(0).max(6),
  deliveryIndex: z.number().int().positive().optional(),
  overLabel: z.string(),
  striker: playerRefSchema,
  nonStriker: playerRefSchema,
  bowler: playerRefSchema,
  runsBat: z.number().int().min(0),
  runsExtras: z.number().int().min(0),
  runsTotal: z.number().int().min(0),
  extraType: extraTypeSchema,
  isLegal: z.boolean(),
  isWicket: z.boolean(),
  wicketType: wicketTypeSchema.nullable(),
  dismissedPlayer: playerRefSchema.nullable().optional(),
  eventCode: z.string(),
  commentary: z.string().nullable(),
  commentaryStatus: commentaryStatusSchema,
  scoreAfter: z
    .object({
      runs: z.number().int().min(0),
      wickets: z.number().int().min(0).max(10),
      overs: z.string(),
      runRate: z.number().min(0),
    })
    .optional(),
  createdAt: z.string(),
});
export type BallDto = z.infer<typeof ballDtoSchema>;

export const ballsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type BallsQuery = z.infer<typeof ballsQuerySchema>;

export const ballsResponseSchema = z.object({
  balls: z.array(ballDtoSchema),
});
export type BallsResponse = z.infer<typeof ballsResponseSchema>;

export const matchSummaryDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  teamA: z.string(),
  teamB: z.string(),
  shortA: z.string(),
  shortB: z.string(),
  venue: z.string(),
  oversPerInnings: z.number().int().positive(),
  status: matchStatusSchema,
  isDemo: z.boolean(),
  currentCycle: z.number().int().positive(),
  currentSeq: z.number().int().min(0),
  currentInnings: z.union([z.literal(1), z.literal(2)]),
  currentOver: z.number().int().positive(),
  scorecard: scorecardDtoSchema.nullable(),
});
export type MatchSummaryDto = z.infer<typeof matchSummaryDtoSchema>;

export const matchesResponseSchema = z.object({
  matches: z.array(matchSummaryDtoSchema),
});
export type MatchesResponse = z.infer<typeof matchesResponseSchema>;
