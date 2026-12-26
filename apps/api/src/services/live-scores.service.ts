import type {
  LiveScoreCategory,
  LiveScoreFormat,
  LiveScoreMatchDto,
  LiveScoresResponse,
} from '@krikbuzz/contracts';
import { getEnv } from '../config/env.js';
import { ensureConnected, getRedis } from '../plugins/redis.js';

const FRESH_CACHE_KEY = 'krikbuzz:live-scores:v1';
const STALE_CACHE_KEY = 'krikbuzz:live-scores:stale:v1';
const STALE_TTL_SEC = 60 * 60 * 24; // 24 hours fallback when upstream is unreachable/rate-limited
const CRICKET_DATA_ENDPOINT = 'https://api.cricapi.com/v1/currentMatches';

interface CricApiRawScore {
  r?: number;
  w?: number;
  o?: number;
  inning?: string;
}

interface CricApiRawTeamInfo {
  name?: string;
  shortname?: string;
  img?: string;
}

interface CricApiRawMatch {
  id?: string;
  name?: string;
  matchType?: string;
  status?: string;
  venue?: string;
  dateTimeGMT?: string;
  teams?: string[];
  teamInfo?: CricApiRawTeamInfo[];
  score?: CricApiRawScore[];
  matchStarted?: boolean;
  matchEnded?: boolean;
}

interface CricApiResponsePayload {
  status?: string;
  reason?: string;
  data?: CricApiRawMatch[];
  info?: {
    hitsToday?: number;
    hitsLimit?: number;
  };
}

export type LiveScoresFetcher = (apiKey: string) => Promise<CricApiResponsePayload>;

let customFetcher: LiveScoresFetcher | null = null;
let inFlightFetch: Promise<LiveScoresResponse> | null = null;

/** Used exclusively by automated tests to avoid live network calls. */
export function setLiveScoresFetcher(fetcher: LiveScoresFetcher | null): void {
  customFetcher = fetcher;
}

const WOMEN_PATTERN = /\b(women|women's|womens|wpl|wbbl|wt20|wodi|w-t20)\b|\b[A-Za-z]+\s+W\b/i;

export function detectFormat(matchType?: string, name?: string): LiveScoreFormat {
  const mt = (matchType ?? '').trim().toLowerCase();
  if (mt === 'test') return 'TEST';
  if (mt === 'odi') return 'ODI';
  if (mt.startsWith('t20')) return 'T20';

  const label = (name ?? '').toLowerCase();
  if (/\btest\b/.test(label)) return 'TEST';
  if (/\bw?odi\b/.test(label)) return 'ODI';
  if (/\bw?t20i?\b/.test(label)) return 'T20';
  return 'OTHER';
}

export function detectCategory(name?: string, teams?: string[]): LiveScoreCategory {
  const combined = `${name ?? ''} ${(teams ?? []).join(' ')}`;
  return WOMEN_PATTERN.test(combined) ? 'WOMEN' : 'MEN';
}

function normalizeMatch(raw: CricApiRawMatch): LiveScoreMatchDto | null {
  if (!raw.id || !raw.name) return null;
  const teams = Array.isArray(raw.teams) ? raw.teams.filter(Boolean) : [];
  const matchStarted = Boolean(raw.matchStarted);
  const matchEnded = Boolean(raw.matchEnded);

  return {
    id: String(raw.id),
    name: raw.name.trim(),
    format: detectFormat(raw.matchType, raw.name),
    category: detectCategory(raw.name, teams),
    status: (raw.status ?? (matchStarted ? 'In progress' : 'Scheduled')).trim(),
    venue: (raw.venue ?? 'Venue TBA').trim(),
    dateTimeGMT: raw.dateTimeGMT ?? null,
    teams,
    teamInfo: (Array.isArray(raw.teamInfo) ? raw.teamInfo : [])
      .filter((t): t is CricApiRawTeamInfo => Boolean(t && t.name))
      .map((t) => ({
        name: t.name!.trim(),
        shortName: (t.shortname ?? t.name!.slice(0, 3)).trim().toUpperCase(),
        img: t.img && /^https:\/\//i.test(t.img) ? t.img : null,
      })),
    scores: (Array.isArray(raw.score) ? raw.score : []).map((s) => ({
      inning: (s.inning ?? 'Innings').trim(),
      runs: Math.max(0, Math.trunc(Number(s.r ?? 0) || 0)),
      wickets: Math.max(0, Math.trunc(Number(s.w ?? 0) || 0)),
      overs: Math.max(0, Number(s.o ?? 0) || 0),
    })),
    isLive: matchStarted && !matchEnded,
    isEnded: matchEnded,
  };
}

function sortMatches(matches: LiveScoreMatchDto[]): LiveScoreMatchDto[] {
  return [...matches].sort((a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    if (a.isEnded !== b.isEnded) return a.isEnded ? 1 : -1;
    const tA = a.dateTimeGMT ? Date.parse(a.dateTimeGMT) : 0;
    const tB = b.dateTimeGMT ? Date.parse(b.dateTimeGMT) : 0;
    return tB - tA;
  });
}

async function defaultFetchCurrentMatches(apiKey: string): Promise<CricApiResponsePayload> {
  const url = `${CRICKET_DATA_ENDPOINT}?apikey=${encodeURIComponent(apiKey)}&offset=0`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`CricketData HTTP ${res.status}`);
    }
    return (await res.json()) as CricApiResponsePayload;
  } finally {
    clearTimeout(timeout);
  }
}

async function readCache(key: string): Promise<LiveScoresResponse | null> {
  try {
    const redis = await ensureConnected(getRedis());
    const raw = await redis.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as LiveScoresResponse;
  } catch {
    return null;
  }
}

async function writeCache(snapshot: LiveScoresResponse, freshTtlSec: number): Promise<void> {
  try {
    const redis = await ensureConnected(getRedis());
    const serialized = JSON.stringify(snapshot);
    await redis.set(FRESH_CACHE_KEY, serialized, 'EX', freshTtlSec);
    await redis.set(STALE_CACHE_KEY, serialized, 'EX', STALE_TTL_SEC);
  } catch {
    // Cache write failures should never break serving live data.
  }
}

export async function clearLiveScoresCache(): Promise<void> {
  try {
    const redis = await ensureConnected(getRedis());
    await redis.del(FRESH_CACHE_KEY, STALE_CACHE_KEY);
  } catch {
    // Ignore when Redis is unavailable in isolated tests.
  }
}

export async function getWorldLiveScores(): Promise<LiveScoresResponse> {
  const env = getEnv();
  const apiKey = env.CRICKET_DATA_API_KEY.trim();

  if (!apiKey) {
    return {
      enabled: false,
      provider: 'cricketdata',
      cached: false,
      stale: false,
      updatedAt: null,
      hitsUsedToday: null,
      hitsLimit: null,
      error: null,
      matches: [],
    };
  }

  // 1. Check shared Redis cache first so all visitors share one upstream hit per TTL window.
  const fresh = await readCache(FRESH_CACHE_KEY);
  if (fresh) {
    return { ...fresh, cached: true, stale: false };
  }

  // 2. Single-flight deduplication prevents thundering-herd upstream bursts.
  if (inFlightFetch) {
    return inFlightFetch;
  }

  inFlightFetch = (async (): Promise<LiveScoresResponse> => {
    try {
      const fetcher = customFetcher ?? defaultFetchCurrentMatches;
      const payload = await fetcher(apiKey);

      if (payload.status && payload.status.toLowerCase() !== 'success') {
        throw new Error(payload.reason ?? `Upstream status: ${payload.status}`);
      }

      const rawList = Array.isArray(payload.data) ? payload.data : [];
      const matches = sortMatches(
        rawList.map(normalizeMatch).filter((m): m is LiveScoreMatchDto => m !== null),
      );

      const snapshot: LiveScoresResponse = {
        enabled: true,
        provider: 'cricketdata',
        cached: false,
        stale: false,
        updatedAt: new Date().toISOString(),
        hitsUsedToday:
          typeof payload.info?.hitsToday === 'number' ? payload.info.hitsToday : null,
        hitsLimit: typeof payload.info?.hitsLimit === 'number' ? payload.info.hitsLimit : null,
        error: null,
        matches,
      };

      await writeCache(snapshot, env.CRICKET_DATA_CACHE_TTL_SEC);
      return snapshot;
    } catch (err) {
      const stale = await readCache(STALE_CACHE_KEY);
      const message = err instanceof Error ? err.message : 'Unable to fetch live cricket scores.';
      if (stale) {
        return {
          ...stale,
          cached: true,
          stale: true,
          error: message,
        };
      }
      return {
        enabled: true,
        provider: 'cricketdata',
        cached: false,
        stale: true,
        updatedAt: null,
        hitsUsedToday: null,
        hitsLimit: null,
        error: message,
        matches: [],
      };
    } finally {
      inFlightFetch = null;
    }
  })();

  return inFlightFetch;
}
