import type { CommentaryInput, InningsSummaryInput, InningsSummaryOutput } from './provider.js';

const NUMBER_TOKEN_REGEX = /\d+(?:\.\d+)?/g;

export function extractNumbers(text: string): string[] {
  return text.match(NUMBER_TOKEN_REGEX) ?? [];
}

function collectAllowedNumberStrings(value: unknown, out: Set<string>): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.add(String(value));
    out.add(String(Math.floor(value)));
    if (!Number.isInteger(value)) {
      out.add(value.toFixed(1));
      out.add(value.toFixed(2));
    }
    return;
  }
  if (typeof value === 'string') {
    for (const num of extractNumbers(value)) {
      out.add(num);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectAllowedNumberStrings(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectAllowedNumberStrings(v, out);
    }
  }
}

/**
 * Verifies every numeric token emitted by an LLM exists in the grounded fact payload.
 * Rejects any invented stat, score, strike rate, or over number.
 */
export function verifyTextNumbersAgainstFacts(
  text: string,
  facts: unknown,
  extraAllowed: string[] = [],
): { valid: boolean; ungroundedNumbers: string[] } {
  const allowed = new Set<string>(extraAllowed);
  collectAllowedNumberStrings(facts, allowed);

  const tokens = extractNumbers(text);
  const ungrounded = tokens.filter((t) => !allowed.has(t));
  return {
    valid: ungrounded.length === 0,
    ungroundedNumbers: ungrounded,
  };
}

/**
 * Guarantees single-line clean commentary (max 180 chars, no markdown/newlines).
 */
export function sanitizeOneLineCommentary(raw: string): string {
  const single = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["']|["']$/g, '');

  if (single.length <= 180) return single;
  return `${single.slice(0, 177).trimEnd()}...`;
}

export function buildDeterministicCommentary(input: CommentaryInput): string {
  if (input.isWicket) {
    const type = input.wicketType ? input.wicketType.toLowerCase().replace('_', ' ') : 'out';
    return `${input.overLabel}: WICKET! ${input.strikerName} dismissed (${type}) by ${input.bowlerName}. ${input.battingTeam} ${input.scoreRuns}/${input.scoreWickets}.`;
  }
  if (input.extraType === 'WIDE') {
    return `${input.overLabel}: Wide ball from ${input.bowlerName}, ${input.runsExtras} extra run${input.runsExtras === 1 ? '' : 's'} added (${input.scoreRuns}/${input.scoreWickets}).`;
  }
  if (input.extraType === 'NO_BALL') {
    return `${input.overLabel}: No ball bowled by ${input.bowlerName}, ${input.runsTotal} run${input.runsTotal === 1 ? '' : 's'} on the delivery (${input.scoreRuns}/${input.scoreWickets}).`;
  }
  if (input.extraType === 'BYE' || input.extraType === 'LEG_BYE') {
    const label = input.extraType === 'BYE' ? 'bye' : 'leg bye';
    return `${input.overLabel}: ${input.runsExtras} ${label}${input.runsExtras === 1 ? '' : 's'} taken off ${input.bowlerName}.`;
  }
  if (input.runsBat === 6) {
    return `${input.overLabel}: SIX! ${input.strikerName} clears the rope off ${input.bowlerName} to move ${input.battingTeam} to ${input.scoreRuns}/${input.scoreWickets}.`;
  }
  if (input.runsBat === 4) {
    return `${input.overLabel}: FOUR! ${input.strikerName} finds the boundary off ${input.bowlerName} (${input.scoreRuns}/${input.scoreWickets}).`;
  }
  if (input.runsBat === 0) {
    return `${input.overLabel}: Dot ball from ${input.bowlerName} to ${input.strikerName} (${input.scoreRuns}/${input.scoreWickets}).`;
  }
  return `${input.overLabel}: ${input.strikerName} takes ${input.runsBat} run${input.runsBat === 1 ? '' : 's'} off ${input.bowlerName} (${input.scoreRuns}/${input.scoreWickets}).`;
}

export function buildDeterministicInningsSummary(input: InningsSummaryInput): InningsSummaryOutput {
  const summaryText = `${input.battingTeam} posted ${input.runs}/${input.wickets} in ${input.overs} overs (run rate ${input.runRate}) against ${input.bowlingTeam}.`;

  const h1 = input.topBatter
    ? `${input.topBatter.name} led the batting with ${input.topBatter.runs} runs off ${input.topBatter.balls} balls (${input.topBatter.fours} fours, ${input.topBatter.sixes} sixes).`
    : `${input.battingTeam} recorded ${input.fours} fours and ${input.sixes} sixes across the innings.`;

  const h2 = input.topBowler
    ? `${input.topBowler.name} topped the bowling figures with ${input.topBowler.wickets}/${input.topBowler.runsConceded} in ${input.topBowler.overs} overs.`
    : `${input.bowlingTeam} conceded ${input.extras} extras during the innings.`;

  const h3 = input.turningPointOver
    ? `Over ${input.turningPointOver.over} swung momentum with ${input.turningPointOver.runs} runs and ${input.turningPointOver.wickets} wicket${input.turningPointOver.wickets === 1 ? '' : 's'}.`
    : `Boundary tally finished at ${input.fours} fours and ${input.sixes} sixes with ${input.extras} extras.`;

  return {
    summaryText,
    highlights: [h1, h2, h3],
  };
}
