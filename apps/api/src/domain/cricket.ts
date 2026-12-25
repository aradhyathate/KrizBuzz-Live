import type { SimulateOutcome } from '@krikbuzz/contracts';
import type { ExtraType, WicketType } from '@prisma/client';

export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== 'WIDE' && extraType !== 'NO_BALL';
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInOver = safeBalls % 6;
  return `${completedOvers}.${ballsInOver}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number((runs / (legalBalls / 6)).toFixed(2));
}

export function computeRequiredRunRate(
  runs: number,
  legalBalls: number,
  oversPerInnings: number,
  targetRuns: number | null,
): number | null {
  if (targetRuns === null) return null;
  const remainingRuns = targetRuns - runs;
  if (remainingRuns <= 0) return 0;
  const remainingBalls = oversPerInnings * 6 - legalBalls;
  if (remainingBalls <= 0) return null;
  return Number((remainingRuns / (remainingBalls / 6)).toFixed(2));
}

export function isBowlerWicket(wicketType: WicketType | null | undefined): boolean {
  if (!wicketType) return false;
  return wicketType !== 'RUN_OUT';
}

export function computeEventCode(params: {
  extraType: ExtraType;
  runsBat: number;
  runsExtras: number;
  isWicket: boolean;
}): string {
  if (params.isWicket) return 'W';
  if (params.extraType === 'WIDE') {
    return params.runsExtras > 1 ? `${params.runsExtras}Wd` : 'Wd';
  }
  if (params.extraType === 'NO_BALL') {
    return params.runsBat > 0 ? `${params.runsBat + 1}Nb` : 'Nb';
  }
  if (params.extraType === 'BYE') {
    return `${params.runsExtras}B`;
  }
  if (params.extraType === 'LEG_BYE') {
    return `${params.runsExtras}Lb`;
  }
  return String(params.runsBat);
}

export function shouldRotateStrike(params: {
  extraType: ExtraType;
  runsBat: number;
  runsExtras: number;
}): boolean {
  if (params.extraType === 'WIDE') {
    return Math.max(0, params.runsExtras - 1) % 2 === 1;
  }
  if (params.extraType === 'BYE' || params.extraType === 'LEG_BYE') {
    return params.runsExtras % 2 === 1;
  }
  return params.runsBat % 2 === 1;
}

export interface DeliverySpec {
  extraType: ExtraType;
  runsBat: number;
  runsExtras: number;
  isWicket: boolean;
  wicketType: WicketType | null;
}

const WICKET_TYPES: WicketType[] = ['CAUGHT', 'BOWLED', 'LBW', 'RUN_OUT', 'STUMPED', 'HIT_WICKET'];

export function outcomeToDeliverySpec(
  outcome: SimulateOutcome,
  rng: () => number = Math.random,
): DeliverySpec {
  switch (outcome) {
    case 'DOT':
      return { extraType: 'NONE', runsBat: 0, runsExtras: 0, isWicket: false, wicketType: null };
    case 'ONE':
      return { extraType: 'NONE', runsBat: 1, runsExtras: 0, isWicket: false, wicketType: null };
    case 'TWO':
      return { extraType: 'NONE', runsBat: 2, runsExtras: 0, isWicket: false, wicketType: null };
    case 'THREE':
      return { extraType: 'NONE', runsBat: 3, runsExtras: 0, isWicket: false, wicketType: null };
    case 'FOUR':
      return { extraType: 'NONE', runsBat: 4, runsExtras: 0, isWicket: false, wicketType: null };
    case 'SIX':
      return { extraType: 'NONE', runsBat: 6, runsExtras: 0, isWicket: false, wicketType: null };
    case 'WIDE':
      return { extraType: 'WIDE', runsBat: 0, runsExtras: 1, isWicket: false, wicketType: null };
    case 'NO_BALL':
      return { extraType: 'NO_BALL', runsBat: 0, runsExtras: 1, isWicket: false, wicketType: null };
    case 'BYE':
      return { extraType: 'BYE', runsBat: 0, runsExtras: 1, isWicket: false, wicketType: null };
    case 'LEG_BYE':
      return { extraType: 'LEG_BYE', runsBat: 0, runsExtras: 1, isWicket: false, wicketType: null };
    case 'WICKET': {
      const idx = Math.floor(rng() * WICKET_TYPES.length);
      return {
        extraType: 'NONE',
        runsBat: 0,
        runsExtras: 0,
        isWicket: true,
        wicketType: WICKET_TYPES[idx] ?? 'CAUGHT',
      };
    }
  }
}

/**
 * Realistic T20 delivery distribution for the always-live demo match.
 */
export function pickRandomOutcome(rng: () => number = Math.random): SimulateOutcome {
  const r = rng();
  if (r < 0.3) return 'DOT';
  if (r < 0.63) return 'ONE';
  if (r < 0.72) return 'TWO';
  if (r < 0.74) return 'THREE';
  if (r < 0.85) return 'FOUR';
  if (r < 0.9) return 'SIX';
  if (r < 0.945) return 'WICKET';
  if (r < 0.975) return 'WIDE';
  if (r < 0.988) return 'NO_BALL';
  if (r < 0.994) return 'BYE';
  return 'LEG_BYE';
}
