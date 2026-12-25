import { z } from 'zod';

export interface ModerationInput {
  text: string;
}

export interface ModerationResult {
  allowed: boolean;
  category: 'clean' | 'harassment' | 'hate_speech' | 'profanity' | 'threat' | 'spam' | 'other';
  confidence: number;
  reason: string | null;
  provider: 'GEMINI' | 'FALLBACK' | 'PREFILTER';
}

export interface CommentaryInput {
  seq: number;
  overLabel: string;
  eventCode: string;
  runsTotal: number;
  runsBat: number;
  runsExtras: number;
  extraType: string;
  isWicket: boolean;
  wicketType: string | null;
  strikerName: string;
  bowlerName: string;
  battingTeam: string;
  scoreRuns: number;
  scoreWickets: number;
  scoreOvers: string;
}

export const askIntentNameSchema = z.enum([
  'CURRENT_SCORE',
  'TOP_SCORER',
  'TOP_BOWLER',
  'RUN_RATE',
  'EXTRAS',
  'BOUNDARIES',
  'RECENT_BALLS',
  'OVER_SUMMARY',
  'PREDICTION_STATS',
  'INNINGS_SUMMARY',
  'OUT_OF_SCOPE',
]);
export type AskIntentName = z.infer<typeof askIntentNameSchema>;

export const askIntentSchema = z.object({
  intent: askIntentNameSchema,
  over: z.number().int().min(1).max(50).optional(),
  innings: z.union([z.literal(1), z.literal(2)]).optional(),
  reason: z.string().optional(),
});
export type AskIntent = z.infer<typeof askIntentSchema>;

export interface InningsSummaryInput {
  inningsNumber: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  extras: number;
  fours: number;
  sixes: number;
  targetRuns: number | null;
  topBatter: { name: string; runs: number; balls: number; fours: number; sixes: number } | null;
  topBowler: { name: string; wickets: number; runsConceded: number; overs: string } | null;
  turningPointOver: { over: number; runs: number; wickets: number } | null;
}

export interface InningsSummaryOutput {
  summaryText: string;
  highlights: [string, string, string];
}

/**
 * Reusable provider interface shared across:
 * 1. Ball-by-ball commentary (async BullMQ)
 * 2. Ask the Match question-to-intent interpretation
 * 3. Fan chat moderation
 * 4. Innings summaries (async BullMQ)
 */
export interface LLMProvider {
  readonly name: 'GEMINI' | 'FALLBACK';
  readonly model: string;
  moderateChat(input: ModerationInput): Promise<ModerationResult>;
  generateCommentary(input: CommentaryInput): Promise<string>;
  interpretQuestion(question: string): Promise<AskIntent>;
  generateInningsSummary(input: InningsSummaryInput): Promise<InningsSummaryOutput>;
}
