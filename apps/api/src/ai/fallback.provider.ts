import { buildDeterministicCommentary, buildDeterministicInningsSummary } from './guardrails.js';
import type {
  AskIntent,
  CommentaryInput,
  InningsSummaryInput,
  InningsSummaryOutput,
  LLMProvider,
  ModerationInput,
  ModerationResult,
} from './provider.js';

export function classifyIntentDeterministically(question: string): AskIntent {
  const q = question.toLowerCase().trim();

  // Explicit out-of-scope checks (future predictions, weather, external history)
  if (
    /\b(who will win|will .* win|predict.*winner|weather|rain|forecast|pitch report|career|test average|odi average|ipl|world cup|salary|wife|age|stadium capacity|news|stock|president)\b/.test(
      q,
    )
  ) {
    return { intent: 'OUT_OF_SCOPE', reason: 'outside_stored_match_data' };
  }

  const overMatch = q.match(/\bover\s*(\d{1,2})\b/);
  if (overMatch?.[1]) {
    const innMatch = q.match(/\binnings\s*(1|2)\b/);
    return {
      intent: 'OVER_SUMMARY',
      over: Number(overMatch[1]),
      innings: innMatch?.[1] === '2' ? 2 : innMatch?.[1] === '1' ? 1 : undefined,
    };
  }

  if (
    /\b(top scorer|highest scorer|most runs|leading run|best batter|best batsman|who scored the most)\b/.test(
      q,
    )
  ) {
    return { intent: 'TOP_SCORER' };
  }
  if (/\b(top bowler|best bowler|most wickets|leading wicket|who took the most)\b/.test(q)) {
    return { intent: 'TOP_BOWLER' };
  }
  if (/\b(run rate|crr|rrr|required rate)\b/.test(q)) {
    return { intent: 'RUN_RATE' };
  }
  if (/\b(extras|wide|wides|no ball|no-ball|byes|leg bye)\b/.test(q)) {
    return { intent: 'EXTRAS' };
  }
  if (/\b(four|fours|six|sixes|boundar)\b/.test(q)) {
    return { intent: 'BOUNDARIES' };
  }
  if (/\b(last ball|recent ball|last over|latest ball|what happened)\b/.test(q)) {
    return { intent: 'RECENT_BALLS' };
  }
  if (/\b(summary|highlight|recap)\b/.test(q)) {
    return { intent: 'INNINGS_SUMMARY' };
  }
  if (/\b(prediction|leaderboard|points)\b/.test(q)) {
    return { intent: 'PREDICTION_STATS' };
  }
  if (/\b(score|runs|wickets|overs|target|chasing|status)\b/.test(q)) {
    return { intent: 'CURRENT_SCORE' };
  }

  return { intent: 'OUT_OF_SCOPE', reason: 'unrecognized_or_unsupported' };
}

export class FallbackLLMProvider implements LLMProvider {
  readonly name = 'FALLBACK' as const;
  readonly model = 'deterministic-fallback-v1';

  async moderateChat(_input: ModerationInput): Promise<ModerationResult> {
    return {
      allowed: true,
      category: 'clean',
      confidence: 0.75,
      reason: null,
      provider: 'FALLBACK',
    };
  }

  async generateCommentary(input: CommentaryInput): Promise<string> {
    return buildDeterministicCommentary(input);
  }

  async interpretQuestion(question: string): Promise<AskIntent> {
    return classifyIntentDeterministically(question);
  }

  async generateInningsSummary(input: InningsSummaryInput): Promise<InningsSummaryOutput> {
    return buildDeterministicInningsSummary(input);
  }
}
