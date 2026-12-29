import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ensureMatchSynced,
  oversFloatToLegalBalls,
} from '../src/services/live-scores-sync.service.js';
import { setLiveScoresFetcher } from '../src/services/live-scores.service.js';

const fakeRedisStore = new Map<string, string>();
const fakeRedis = {
  status: 'ready',
  get: vi.fn(async (key: string) => fakeRedisStore.get(key) ?? null),
  set: vi.fn(async (key: string, val: string) => {
    fakeRedisStore.set(key, val);
    return 'OK';
  }),
  del: vi.fn(async () => 0),
};

vi.mock('../src/plugins/redis.js', () => ({
  getRedis: () => fakeRedis,
  ensureConnected: async (c: unknown) => c,
}));

describe('Real match lazy DB sync', () => {
  const originalKey = process.env.CRICKET_DATA_API_KEY;

  afterEach(() => {
    fakeRedisStore.clear();
    setLiveScoresFetcher(null);
    if (originalKey === undefined) delete process.env.CRICKET_DATA_API_KEY;
    else process.env.CRICKET_DATA_API_KEY = originalKey;
  });

  it('converts cricket overs notation to legal balls accurately', () => {
    expect(oversFloatToLegalBalls(0)).toBe(0);
    expect(oversFloatToLegalBalls(11.5)).toBe(71);
    expect(oversFloatToLegalBalls(20)).toBe(120);
    expect(oversFloatToLegalBalls(145.2)).toBe(872);
  });

  it('never touches the demo match', async () => {
    const upsertMatch = vi.fn();
    const fakePrisma = {
      match: {
        findUnique: vi.fn(async () => ({ id: 'demo', isDemo: true })),
        upsert: upsertMatch,
      },
      innings: { upsert: vi.fn() },
    };

    const result = await ensureMatchSynced(fakePrisma as never, 'demo');
    expect(result.match?.id).toBe('demo');
    expect(result.externalMatch).toBeNull();
    expect(upsertMatch).not.toHaveBeenCalled();
  });

  it('upserts real CricketData.org match and innings with isDemo: false', async () => {
    process.env.CRICKET_DATA_API_KEY = 'test_key';
    vi.resetModules();
    const { setLiveScoresFetcher: setFetcher } = await import(
      '../src/services/live-scores.service.js'
    );
    const { ensureMatchSynced: syncMatch } = await import(
      '../src/services/live-scores-sync.service.js'
    );

    setFetcher(async () => ({
      status: 'success',
      data: [
        {
          id: 'real-intl-1',
          matchType: 't20',
          ms: 'live',
          t1: 'India Women [INDW]',
          t2: 'South Africa Women [SAW]',
          t1s: '92/4 (11.5)',
          t2s: '179/6 (20)',
          status: 'India Women need 88 runs in 49 balls',
          series: 'India Women tour of South Africa, 2026',
          dateTimeGMT: '2026-12-29T17:00:00',
        },
      ],
    }));

    const upsertMatch = vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({
      ...create,
    }));
    const upsertInnings = vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({
      ...create,
    }));
    const fakePrisma = {
      match: {
        findUnique: vi.fn(async () => null),
        upsert: upsertMatch,
      },
      innings: { upsert: upsertInnings },
    };

    const result = await syncMatch(fakePrisma as never, 'real-intl-1');
    expect(result.externalMatch?.id).toBe('real-intl-1');
    expect(upsertMatch).toHaveBeenCalledTimes(1);
    expect(upsertMatch.mock.calls[0]![0].create.isDemo).toBe(false);
    expect(upsertMatch.mock.calls[0]![0].create.status).toBe('LIVE');
    expect(upsertInnings).toHaveBeenCalledTimes(2);
    // Completed 1st innings (SA Women 20 ov) stored as innings 1, live chase (IND Women 11.5 ov) as innings 2
    expect(upsertInnings.mock.calls[0]![0].create.legalBalls).toBe(120);
    expect(upsertInnings.mock.calls[1]![0].create.legalBalls).toBe(71);
    expect(upsertMatch.mock.calls[0]![0].create.battingTeam).toBe('INDW');
  });

  it('orders the sole not-all-out innings as active in a live Test match', async () => {
    process.env.CRICKET_DATA_API_KEY = 'test_key';
    vi.resetModules();
    const { setLiveScoresFetcher: setFetcher } = await import(
      '../src/services/live-scores.service.js'
    );
    const { ensureMatchSynced: syncMatch } = await import(
      '../src/services/live-scores-sync.service.js'
    );

    setFetcher(async () => ({
      status: 'success',
      data: [
        {
          id: 'real-test-1',
          matchType: 'test',
          ms: 'live',
          t1: 'Australia [AUS]',
          t2: 'New Zealand [NZ]',
          t1s: '233/4 (78)',
          t2s: '374/10 (145.2)',
          status: 'Day 4: Stumps - Australia lead by 87 runs',
          series: 'New Zealand tour of Australia, 2026-27',
          dateTimeGMT: '2026-12-26T00:00:00',
        },
      ],
    }));

    const upsertMatch = vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({
      ...create,
    }));
    const upsertInnings = vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({
      ...create,
    }));
    const fakePrisma = {
      match: {
        findUnique: vi.fn(async () => null),
        upsert: upsertMatch,
      },
      innings: { upsert: upsertInnings },
    };

    const result = await syncMatch(fakePrisma as never, 'real-test-1');
    expect(result.externalMatch?.id).toBe('real-test-1');
    expect(upsertMatch.mock.calls[0]![0].create.battingTeam).toBe('AUS');
    expect(upsertInnings.mock.calls[0]![0].create.battingTeam).toBe('NZ');
    expect(upsertInnings.mock.calls[1]![0].create.battingTeam).toBe('AUS');
    expect(upsertInnings.mock.calls[1]![0].create.runs).toBe(233);
  });
});
