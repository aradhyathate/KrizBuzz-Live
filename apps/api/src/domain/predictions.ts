import type { PredictionBucket as WireBucket } from '@krikbuzz/contracts';
import type { PredictionBucket as PrismaBucket } from '@prisma/client';

const BUCKET_ORDER: readonly WireBucket[] = ['0-5', '6-10', '11+'] as const;

export function toPrismaBucket(bucket: WireBucket): PrismaBucket {
  switch (bucket) {
    case '0-5':
      return 'ZERO_TO_FIVE';
    case '6-10':
      return 'SIX_TO_TEN';
    case '11+':
      return 'ELEVEN_PLUS';
  }
}

export function fromPrismaBucket(bucket: PrismaBucket): WireBucket {
  switch (bucket) {
    case 'ZERO_TO_FIVE':
      return '0-5';
    case 'SIX_TO_TEN':
      return '6-10';
    case 'ELEVEN_PLUS':
      return '11+';
  }
}

export function classifyRunsBucket(actualRuns: number): WireBucket {
  if (actualRuns <= 5) return '0-5';
  if (actualRuns <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(
  predicted: WireBucket,
  actualRuns: number,
): {
  points: 0 | 3 | 10;
  actualBucket: WireBucket;
  isExact: boolean;
  isAdjacent: boolean;
} {
  const actualBucket = classifyRunsBucket(Math.max(0, actualRuns));
  const predIdx = BUCKET_ORDER.indexOf(predicted);
  const actualIdx = BUCKET_ORDER.indexOf(actualBucket);
  const distance = Math.abs(predIdx - actualIdx);

  if (distance === 0) {
    return { points: 10, actualBucket, isExact: true, isAdjacent: false };
  }
  if (distance === 1) {
    return { points: 3, actualBucket, isExact: false, isAdjacent: true };
  }
  return { points: 0, actualBucket, isExact: false, isAdjacent: false };
}
