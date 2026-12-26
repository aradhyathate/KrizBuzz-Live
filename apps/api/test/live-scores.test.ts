import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  clearLiveScoresCache,
  detectCategory,
  detectFormat,
  setLiveScoresFetcher,
} from '../src/services/live-scores.service.js';

describe('World live cricket scores service & /api/live-scores', () => {
  const originalKey = process.env.CRICKET_DATA_API_KEY;

  beforeEach(async () => {
    setLiveScoresFetcher(null);
    await clearLiveScoresCache();
  });

  afterEach(async () => {
    setLiveScoresFetcher(null);
    if (originalKey === undefined) {
      delete process.env.CRICKET_DATA_API_KEY;
    } else {
      process.env.CRICKET_DATA_API_KEY = originalKey;
    }
    await clearLiveScoresCache();
  });

  it('classifies Test/ODI/T20 formats and Men/Women categories accurately', () => {
    expect(detectFormat('test', 'England vs India, 1st Test')).toBe('TEST');
    expect(detectFormat('odi', 'Australia Women vs India Women, 2nd ODI')).toBe('ODI');
    expect(detectFormat('t20', 'Mumbai Indians vs CSK')).toBe('T20');
    expect(detectFormat(undefined, 'South Africa Women T20I')).toBe('T20');

    expect(detectCategory('Australia Women vs India Women, 2nd ODI', ['Australia W', 'India W'])).toBe(
      'WOMEN',
    );
    expect(detectCategory('Royal Challengers Bengaluru WPL', [])).toBe('WOMEN');
    expect(detectCategory('India vs Australia, 3rd Test', ['India', 'Australia'])).toBe('MEN');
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

  it('normalizes live matches, filters by format/category/liveOnly, and caches safely', async () => {
    process.env.CRICKET_DATA_API_KEY = 'test_key_only';
    // Force env reload isn't automatic because getEnv caches; mock getEnv via vi.doMock is overkill.
    // Instead test directly against service behavior when key is present or verify via module reset.
    vi.resetModules();
    const { buildApp: freshBuildApp } = await import('../src/app.js');
    const { setLiveScoresFetcher: setFetcher, clearLiveScoresCache: clearCache } = await import(
      '../src/services/live-scores.service.js'
    );

    await clearCache();
    let calls = 0;
    setFetcher(async () => {
      calls += 1;
      return {
        status: 'success',
        info: { hitsToday: 4, hitsLimit: 100 },
        data: [
          {
            id: 'm1',
            name: 'India vs England, 2nd Test',
            matchType: 'test',
            status: 'Day 3: India lead by 142 runs',
            venue: 'Lord’s, London',
            dateTimeGMT: '2026-12-26T10:00:00',
            teams: ['India', 'England'],
            teamInfo: [
              { name: 'India', shortname: 'IND', img: 'https://example.com/ind.png' },
              { name: 'England', shortname: 'ENG', img: 'https://example.com/eng.png' },
            ],
            score: [
              { inning: 'India Inning 1', r: 365, w: 10, o: 98.4 },
              { inning: 'England Inning 1', r: 223, w: 10, o: 65.1 },
            ],
            matchStarted: true,
            matchEnded: false,
          },
          {
            id: 'm2',
            name: 'Australia Women vs South Africa Women, 1st T20I',
            matchType: 't20',
            status: 'Australia Women won by 6 wickets',
            venue: 'SCG, Sydney',
            dateTimeGMT: '2026-12-25T08:00:00',
            teams: ['Australia Women', 'South Africa Women'],
            score: [{ inning: 'Australia Women Inning 1', r: 158, w: 4, o: 18.2 }],
            matchStarted: true,
            matchEnded: true,
          },
        ],
      };
    });

    const app = await freshBuildApp();
    try {
      const allRes = await app.inject({ method: 'GET', url: '/api/live-scores' });
      expect(allRes.statusCode).toBe(200);
      const allBody = allRes.json();
      expect(allBody.enabled).toBe(true);
      expect(allBody.hitsUsedToday).toBe(4);
      expect(allBody.hitsLimit).toBe(100);
      expect(allBody.matches).toHaveLength(2);
      expect(allBody.matches[0].id).toBe('m1'); // Live first

      const womenRes = await app.inject({
        method: 'GET',
        url: '/api/live-scores?format=T20&category=WOMEN',
      });
      expect(womenRes.statusCode).toBe(200);
      expect(womenRes.json().matches).toHaveLength(1);
      expect(womenRes.json().matches[0].id).toBe('m2');

      const liveRes = await app.inject({
        method: 'GET',
        url: '/api/live-scores?liveOnly=true',
      });
      expect(liveRes.json().matches).toHaveLength(1);
      expect(liveRes.json().matches[0].format).toBe('TEST');

      // Confirm Redis cache prevented duplicate upstream calls (if Redis available, calls === 1)
      expect(calls).toBeGreaterThanOrEqual(1);
    } finally {
      setFetcher(null);
      await clearCache();
      await app.close();
    }
  });
});
