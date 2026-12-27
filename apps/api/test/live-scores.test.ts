import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fakeRedisStore = new Map<string, string>();
const fakeRedis = {
  status: 'ready',
  get: vi.fn(async (key: string) => fakeRedisStore.get(key) ?? null),
  set: vi.fn(async (key: string, val: string) => {
    fakeRedisStore.set(key, val);
    return 'OK';
  }),
  del: vi.fn(async (...keys: string[]) => {
    let removed = 0;
    for (const k of keys) {
      if (fakeRedisStore.delete(k)) removed += 1;
    }
    return removed;
  }),
  ping: vi.fn(async () => 'PONG'),
  quit: vi.fn(async () => 'OK'),
  disconnect: vi.fn(),
};

vi.mock('../src/plugins/redis.js', () => ({
  getRedis: () => fakeRedis,
  getRedisPublisher: () => fakeRedis,
  getRedisSubscriber: () => fakeRedis,
  ensureConnected: async (client: unknown) => client,
  getBullMqConnectionOptions: () => ({ host: '127.0.0.1', port: 6379, maxRetriesPerRequest: null }),
  pingRedis: async () => true,
  disconnectRedis: async () => undefined,
}));

import { buildApp } from '../src/app.js';
import {
  clearLiveScoresCache,
  detectCategory,
  detectFormat,
  detectInternational,
  setLiveScoresFetcher,
} from '../src/services/live-scores.service.js';

describe('World live cricket scores service & /api/live-scores', () => {
  const originalKey = process.env.CRICKET_DATA_API_KEY;

  beforeEach(async () => {
    fakeRedisStore.clear();
    setLiveScoresFetcher(null);
    await clearLiveScoresCache();
  });

  afterEach(async () => {
    fakeRedisStore.clear();
    setLiveScoresFetcher(null);
    if (originalKey === undefined) {
      delete process.env.CRICKET_DATA_API_KEY;
    } else {
      process.env.CRICKET_DATA_API_KEY = originalKey;
    }
    await clearLiveScoresCache();
  });

  it('classifies Test/ODI/T20 formats, Men/Women categories, and International scope', () => {
    expect(detectFormat('test', 'England vs India, 1st Test')).toBe('TEST');
    expect(detectFormat('odi', 'Australia Women vs India Women, 2nd ODI')).toBe('ODI');
    expect(detectFormat('t20', 'Mumbai Indians vs CSK')).toBe('T20');
    expect(detectFormat(undefined, 'South Africa Women T20I')).toBe('T20');

    expect(
      detectCategory('Australia Women vs India Women, 2nd ODI', ['Australia W', 'India W']),
    ).toBe('WOMEN');
    expect(detectCategory('Royal Challengers Bengaluru WPL', [])).toBe('WOMEN');
    expect(detectCategory('India vs Australia, 3rd Test', ['India', 'Australia'])).toBe('MEN');

    expect(
      detectInternational('India vs Australia — Border-Gavaskar Trophy', ['India', 'Australia']),
    ).toBe(true);
    expect(
      detectInternational(
        'Australia Women vs South Africa Women',
        ['Australia Women', 'South Africa Women'],
        'South Africa Women tour of Australia',
      ),
    ).toBe(true);
    expect(
      detectInternational('Gujarat vs Mumbai — Vijay Hazare Trophy Elite 2026-27', [
        'Gujarat',
        'Mumbai',
      ]),
    ).toBe(false);
    expect(
      detectInternational('Mumbai Indians vs Chennai Super Kings', [
        'Mumbai Indians',
        'Chennai Super Kings',
      ]),
    ).toBe(false);
  });

  it('returns enabled: false gracefully when CRICKET_DATA_API_KEY is unset', async () => {
    delete process.env.CRICKET_DATA_API_KEY;
    const app = await buildApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/api/live-scores' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.enabled).toBe(false);
      expect(body.matches).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('fetches cricScore, ranks International first, includes Live/Upcoming/Result, and caches cleanly', async () => {
    process.env.CRICKET_DATA_API_KEY = 'test_key_only';
    vi.resetModules();
    const { buildApp: freshBuildApp } = await import('../src/app.js');
    const { setLiveScoresFetcher: setFetcher, clearLiveScoresCache: clearCache } = await import(
      '../src/services/live-scores.service.js'
    );

    await clearCache();
    let cricScoreCalls = 0;
    setFetcher(async (_key, endpoint) => {
      expect(endpoint).toBe('cricScore');
      cricScoreCalls += 1;
      return {
        status: 'success',
        info: { hitsToday: 8, hitsLimit: 100 },
        data: [
          {
            id: 'dom-live',
            matchType: 'odi',
            ms: 'live',
            t1: 'Gujarat [GUJ]',
            t2: 'Mumbai [MUM]',
            t1s: '188/4 (34)',
            t2s: '',
            status: 'Mumbai opt to bowl',
            series: 'Vijay Hazare Trophy Elite 2026-27',
            dateTimeGMT: '2026-12-27T03:30:00',
          },
          {
            id: 'intl-live',
            matchType: 'test',
            ms: 'live',
            t1: 'Australia [AUS]',
            t2: 'India [IND]',
            t1s: '310/10 (92) & 124/2 (31)',
            t2s: '275/10 (84)',
            status: 'Day 3: Australia lead by 159 runs',
            series: 'India tour of Australia, 2026',
            dateTimeGMT: '2026-12-26T23:30:00',
          },
          {
            id: 'intl-up',
            matchType: 't20',
            ms: 'fixture',
            t1: 'England Women [ENGW]',
            t2: 'New Zealand Women [NZW]',
            t1s: '',
            t2s: '',
            status: 'Match starts at Dec 28, 10:00 GMT',
            series: 'New Zealand Women tour of England',
            dateTimeGMT: '2026-12-28T10:00:00',
          },
          {
            id: 'intl-res',
            matchType: 'odi',
            ms: 'result',
            t1: 'South Africa [SA]',
            t2: 'Pakistan [PAK]',
            t1s: '280/7 (50)',
            t2s: '284/5 (47.2)',
            status: 'Pakistan won by 5 wickets',
            series: 'Pakistan tour of South Africa',
            dateTimeGMT: '2026-12-26T08:00:00',
          },
        ],
      };
    });

    const app = await freshBuildApp();
    try {
      const allRes = await app.inject({ method: 'GET', url: '/api/live-scores' });
      expect(allRes.statusCode).toBe(200);
      const body = allRes.json();
      expect(body.sourceEndpoint).toBe('cricScore');
      expect(body.cached).toBe(false);
      expect(body.matches).toHaveLength(4);
      // Ranking: Live International -> Live Domestic -> Upcoming International -> Result International
      expect(body.matches.map((m: { id: string }) => m.id)).toEqual([
        'intl-live',
        'dom-live',
        'intl-up',
        'intl-res',
      ]);
      // Multi-innings Test string parsed cleanly
      expect(body.matches[0].scores).toHaveLength(3);
      expect(body.matches[0].scores[0].rawText).toBe('310/10 (92)');

      const upRes = await app.inject({ method: 'GET', url: '/api/live-scores?state=UPCOMING' });
      expect(upRes.json().cached).toBe(true);
      expect(upRes.json().matches.map((m: { id: string }) => m.id)).toEqual(['intl-up']);

      const intlRes = await app.inject({
        method: 'GET',
        url: '/api/live-scores?scope=INTERNATIONAL',
      });
      expect(intlRes.json().matches).toHaveLength(3);

      const womenRes = await app.inject({
        method: 'GET',
        url: '/api/live-scores?category=WOMEN',
      });
      expect(womenRes.json().matches.map((m: { id: string }) => m.id)).toEqual(['intl-up']);

      // Verified: 4 HTTP requests triggered only 1 upstream API call thanks to Redis cache.
      expect(cricScoreCalls).toBe(1);
    } finally {
      setFetcher(null);
      await clearCache();
      await app.close();
    }
  });

  it('falls back gracefully to currentMatches when cricScore fails', async () => {
    process.env.CRICKET_DATA_API_KEY = 'test_key_only';
    vi.resetModules();
    const { buildApp: freshBuildApp } = await import('../src/app.js');
    const { setLiveScoresFetcher: setFetcher, clearLiveScoresCache: clearCache } = await import(
      '../src/services/live-scores.service.js'
    );

    await clearCache();
    setFetcher(async (_key, endpoint) => {
      if (endpoint === 'cricScore') {
        throw new Error('cricScore temporarily unavailable');
      }
      return {
        status: 'success',
        info: { hitsToday: 9, hitsLimit: 100 },
        data: [
          {
            id: 'cm-1',
            name: 'India vs England, 1st ODI',
            matchType: 'odi',
            status: 'India opt to bat',
            venue: 'Wankhede Stadium, Mumbai',
            dateTimeGMT: '2026-12-27T08:00:00',
            teams: ['India', 'England'],
            score: [{ inning: 'India Inning 1', r: 112, w: 2, o: 18.4 }],
            matchStarted: true,
            matchEnded: false,
          },
        ],
      };
    });

    const app = await freshBuildApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/api/live-scores' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.sourceEndpoint).toBe('currentMatches');
      expect(body.matches).toHaveLength(1);
      expect(body.matches[0].isInternational).toBe(true);
      expect(body.matches[0].matchState).toBe('LIVE');
    } finally {
      setFetcher(null);
      await clearCache();
      await app.close();
    }
  });
});
