import type {
  LiveScoreCategory,
  LiveScoreFormat,
  LiveScoreInningsDto,
  LiveScoreMatchDto,
  LiveScoresResponse,
  LiveScoreState,
} from '@krikbuzz/contracts';
import { getEnv } from '../config/env.js';
import { ensureConnected, getRedis } from '../plugins/redis.js';

const FRESH_CACHE_KEY = 'krikbuzz:live-scores:v2';
const STALE_CACHE_KEY = 'krikbuzz:live-scores:stale:v2';
const STALE_TTL_SEC = 60 * 60 * 24; // 24 hours fallback when upstream is unreachable/rate-limited
const CRIC_SCORE_ENDPOINT = 'https://api.cricapi.com/v1/cricScore';
const CURRENT_MATCHES_ENDPOINT = 'https://api.cricapi.com/v1/currentMatches';

interface CricScoreRawMatch {
  id?: string;
  dateTimeGMT?: string;
  matchType?: string;
  status?: string;
  ms?: string; // "live" | "fixture" | "result"
  t1?: string;
  t2?: string;
  t1s?: string;
  t2s?: string;
  t1img?: string;
  t2img?: string;
  series?: string;
}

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

export interface CricApiResponsePayload<T = unknown> {
  status?: string;
  reason?: string;
  data?: T[];
  info?: {
    hitsToday?: number;
    hitsLimit?: number;
  };
}

export type LiveScoresFetcher = (
  apiKey: string,
  endpoint: 'cricScore' | 'currentMatches',
) => Promise<CricApiResponsePayload>;

let customFetcher: LiveScoresFetcher | null = null;
let inFlightFetch: Promise<LiveScoresResponse> | null = null;

/** Used exclusively by automated tests to avoid live network calls. */
export function setLiveScoresFetcher(fetcher: LiveScoresFetcher | null): void {
  customFetcher = fetcher;
}

const WOMEN_PATTERN = /\b(women|women's|womens|wpl|wbbl|wt20|wodi|w-t20)\b|\b[A-Za-z]+\s+W\b/i;

const DOMESTIC_EXCLUDE_PATTERN =
  /\b(vijay hazare|ranji|syed mushtaq|duleep|deodhar|irani|sheffield shield|county championship|one-day cup|ford trophy|plunket shield|softball|club|district|state|academy|university|premier division|local|legends|veterans)\b/i;

const MARQUEE_LEAGUE_PATTERN =
  /\b(ipl|indian premier league|wpl|bbl|big bash|wbbl|psl|sa20|ilt20|cpl|caribbean premier league|the hundred|lpl|super smash|mlc|major league cricket)\b/i;

const NATIONAL_TEAM_PATTERN =
  /\b(india|australia|england|pakistan|south africa|new zealand|sri lanka|west indies|bangladesh|afghanistan|zimbabwe|ireland|scotland|netherlands|nepal|namibia|united arab emirates|uae|oman|usa|united states|canada|uganda|papua new guinea|png|hong kong|thailand|kenya|jersey|bermuda|malaysia|singapore|qatar|kuwait|bahrain)\b/i;

const INTL_SERIES_PATTERN =
  /\b(icc|world cup|champions trophy|asia cup|ashes|tour of|t20i|wt20i|wodi|tri-series|bilateral|border-gavaskar|test series|odi series)\b/i;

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

export function detectCategory(name?: string, teams?: string[], series?: string): LiveScoreCategory {
  const combined = `${name ?? ''} ${series ?? ''} ${(teams ?? []).join(' ')}`;
  return WOMEN_PATTERN.test(combined) ? 'WOMEN' : 'MEN';
}

export function detectInternational(
  name: string,
  teams: string[],
  series?: string | null,
): boolean {
  const combined = `${name} ${series ?? ''}`;
  if (DOMESTIC_EXCLUDE_PATTERN.test(combined)) return false;
  if (INTL_SERIES_PATTERN.test(combined)) return true;

  // Check if at least two distinct national teams are playing (ignoring A/U19/domestic suffixes if excluded above).
  const matchedTeams = teams.filter((t) => NATIONAL_TEAM_PATTERN.test(t));
  if (matchedTeams.length >= 2) {
    // Avoid misclassifying franchise teams like "India Capitals" or "Mumbai Indians"
    if (/\b(indians|capitals|kings|royals|super kings|knights|warriors|strikers|hurricanes|heat|scorchers|sixers|thunder|stars|renegades|challengers|giants|titans|riders)\b/i.test(teams.join(' '))) {
      return false;
    }
    return true;
  }
  return false;
}

function isMarqueeLeague(match: LiveScoreMatchDto): boolean {
  return MARQUEE_LEAGUE_PATTERN.test(`${match.name} ${match.series ?? ''}`);
}

function parseTeamLabel(raw?: string): { name: string; shortName: string } {
  const cleaned = (raw ?? '').trim();
  const bracketMatch = cleaned.match(/^(.+?)\s*\[([^\]]+)\]\s*$/);
  if (bracketMatch) {
    return {
      name: bracketMatch[1]!.trim(),
      shortName: bracketMatch[2]!.trim().toUpperCase(),
    };
  }
  return {
    name: cleaned || 'Team',
    shortName: cleaned.slice(0, 3).toUpperCase() || 'TBC',
  };
}

function parseScoreString(teamLabel: string, rawScore?: string): LiveScoreInningsDto[] {
  const trimmed = (rawScore ?? '').trim();
  if (!trimmed) return [];

  // Supports single or multi-innings Test strings e.g. "365/10 (98.4) & 120/2 (32)"
  const parts = trimmed.split(/\s*&\s*/).filter(Boolean);
  return parts.map((part, idx) => {
    const m = part.match(/(\d+)(?:\/(\d+))?(?:\s*\(([\d.]+)\s*(?:ov|overs?)?\))?/i);
    if (!m) {
      return {
        inning: parts.length > 1 ? `${teamLabel} Inn ${idx + 1}` : teamLabel,
        runs: 0,
        wickets: 0,
        overs: 0,
        rawText: part.trim(),
      };
    }
    return {
      inning: parts.length > 1 ? `${teamLabel} Inn ${idx + 1}` : teamLabel,
      runs: Math.max(0, Math.trunc(Number(m[1] ?? 0) || 0)),
      wickets: Math.max(0, Math.trunc(Number(m[2] ?? 0) || 0)),
      overs: Math.max(0, Number(m[3] ?? 0) || 0),
      rawText: part.trim(),
    };
  });
}

function normalizeCricScoreMatch(raw: CricScoreRawMatch): LiveScoreMatchDto | null {
  if (!raw.id) return null;
  const t1 = parseTeamLabel(raw.t1);
  const t2 = parseTeamLabel(raw.t2);
  const teams = [t1.name, t2.name].filter(Boolean);
  const series = raw.series?.trim() || null;
  const matchName = series ? `${t1.name} vs ${t2.name} — ${series}` : `${t1.name} vs ${t2.name}`;

  const msRaw = (raw.ms ?? '').trim().toLowerCase();
  let matchState: LiveScoreState = 'UPCOMING';
  if (msRaw === 'live') {
    matchState = 'LIVE';
  } else if (msRaw === 'result' || msRaw === 'completed' || msRaw === 'finished') {
    matchState = 'RESULT';
  } else if (msRaw === 'fixture' || msRaw === 'upcoming') {
    matchState = 'UPCOMING';
  } else if (raw.status && /\b(won|drawn|tied|no result|abandoned)\b/i.test(raw.status)) {
    matchState = 'RESULT';
  } else if (raw.t1s || raw.t2s) {
    matchState = 'LIVE';
  }

  const scores = [
    ...parseScoreString(t1.name, raw.t1s),
    ...parseScoreString(t2.name, raw.t2s),
  ];

  const isLive = matchState === 'LIVE';
  const isEnded = matchState === 'RESULT';

  return {
    id: String(raw.id),
    name: matchName,
    series,
    format: detectFormat(raw.matchType, matchName),
    category: detectCategory(matchName, teams, series ?? undefined),
    matchState,
    isInternational: detectInternational(matchName, teams, series),
    status: (
      raw.status ??
      (isLive ? 'In progress' : isEnded ? 'Completed' : 'Scheduled')
    ).trim(),
    venue: series ?? 'International / League Fixture',
    dateTimeGMT: raw.dateTimeGMT ?? null,
    teams,
    teamInfo: [
      {
        name: t1.name,
        shortName: t1.shortName,
        img: raw.t1img && /^https:\/\//i.test(raw.t1img) ? raw.t1img : null,
      },
      {
        name: t2.name,
        shortName: t2.shortName,
        img: raw.t2img && /^https:\/\//i.test(raw.t2img) ? raw.t2img : null,
      },
    ],
    scores,
    isLive,
    isEnded,
  };
}

function normalizeCurrentMatch(raw: CricApiRawMatch): LiveScoreMatchDto | null {
  if (!raw.id || !raw.name) return null;
  const teams = Array.isArray(raw.teams) ? raw.teams.filter(Boolean) : [];
  const matchStarted = Boolean(raw.matchStarted);
  const matchEnded = Boolean(raw.matchEnded);
  const matchState: LiveScoreState = matchEnded
    ? 'RESULT'
    : matchStarted
      ? 'LIVE'
      : 'UPCOMING';

  return {
    id: String(raw.id),
    name: raw.name.trim(),
    series: null,
    format: detectFormat(raw.matchType, raw.name),
    category: detectCategory(raw.name, teams),
    matchState,
    isInternational: detectInternational(raw.name, teams),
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
    isLive: matchState === 'LIVE',
    isEnded: matchState === 'RESULT',
  };
}

function rankTier(m: LiveScoreMatchDto): number {
  const intl = m.isInternational;
  const marquee = isMarqueeLeague(m);
  if (m.matchState === 'LIVE') {
    if (intl) return 0;
    if (marquee) return 1;
    return 2;
  }
  if (m.matchState === 'UPCOMING') {
    if (intl) return 3;
    if (marquee) return 4;
    return 5;
  }
  // RESULT
  if (intl) return 6;
  if (marquee) return 7;
  return 8;
}

export function sortMatches(matches: LiveScoreMatchDto[]): LiveScoreMatchDto[] {
  return [...matches].sort((a, b) => {
    const tierDiff = rankTier(a) - rankTier(b);
    if (tierDiff !== 0) return tierDiff;
    const tA = a.dateTimeGMT ? Date.parse(a.dateTimeGMT) : 0;
    const tB = b.dateTimeGMT ? Date.parse(b.dateTimeGMT) : 0;
    // Upcoming: soonest first. Live / Result: most recent first.
    if (a.matchState === 'UPCOMING') {
      return (tA || Number.MAX_SAFE_INTEGER) - (tB || Number.MAX_SAFE_INTEGER);
    }
    return tB - tA;
  });
}

async function defaultFetchEndpoint(
  apiKey: string,
  endpoint: 'cricScore' | 'currentMatches',
): Promise<CricApiResponsePayload> {
  const base =
    endpoint === 'cricScore'
      ? `${CRIC_SCORE_ENDPOINT}?apikey=${encodeURIComponent(apiKey)}`
      : `${CURRENT_MATCHES_ENDPOINT}?apikey=${encodeURIComponent(apiKey)}&offset=0`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(base, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`CricketData ${endpoint} HTTP ${res.status}`);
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
      const fetcher = customFetcher ?? defaultFetchEndpoint;

      // Primary: /v1/cricScore (1 hit returns live + recent results + upcoming without 25-item cap)
      let sourceEndpoint: 'cricScore' | 'currentMatches' = 'cricScore';
      let payload: CricApiResponsePayload;
      let matches: LiveScoreMatchDto[] = [];

      try {
        payload = await fetcher(apiKey, 'cricScore');
        if (payload.status && payload.status.toLowerCase() !== 'success') {
          throw new Error(payload.reason ?? `Upstream status: ${payload.status}`);
        }
        const rawList = Array.isArray(payload.data) ? (payload.data as CricScoreRawMatch[]) : [];
        matches = sortMatches(
          rawList.map(normalizeCricScoreMatch).filter((m): m is LiveScoreMatchDto => m !== null),
        );
        if (matches.length === 0) {
          throw new Error('Empty cricScore payload');
        }
      } catch {
        // Graceful fallback to /v1/currentMatches
        sourceEndpoint = 'currentMatches';
        payload = await fetcher(apiKey, 'currentMatches');
        if (payload.status && payload.status.toLowerCase() !== 'success') {
          throw new Error(payload.reason ?? `Upstream status: ${payload.status}`);
        }
        const rawList = Array.isArray(payload.data) ? (payload.data as CricApiRawMatch[]) : [];
        matches = sortMatches(
          rawList.map(normalizeCurrentMatch).filter((m): m is LiveScoreMatchDto => m !== null),
        );
      }

      const snapshot: LiveScoresResponse = {
        enabled: true,
        provider: 'cricketdata',
        sourceEndpoint,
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
