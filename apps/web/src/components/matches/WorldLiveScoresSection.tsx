'use client';

import type {
  LiveScoreCategory,
  LiveScoreFormat,
  LiveScoreMatchDto,
  LiveScoreState,
} from '@krikbuzz/contracts';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Clock, Globe, MapPin } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { krikApi } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';

type FormatFilter = 'ALL' | LiveScoreFormat;
type CategoryFilter = 'ALL' | LiveScoreCategory;
type StateFilter = 'ALL' | LiveScoreState;
type ScopeFilter = 'ALL' | 'INTERNATIONAL' | 'DOMESTIC';

const PREVIEW_COUNT = 6;

function formatAge(iso: string | null): string | null {
  if (!iso) return null;
  const diffSec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return 'just now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  return `${hrs}h ago`;
}

function formatStartTime(iso: string | null): string | null {
  if (!iso) return null;
  const normalized = /Z|[+-]\d{2}:\d{2}$/.test(iso) ? iso : `${iso}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBadgeTone(fmt: LiveScoreFormat): string {
  if (fmt === 'TEST') return 'border-slate-300 bg-slate-100 text-slate-800';
  if (fmt === 'ODI') return 'border-blue-200 bg-blue-50 text-primary';
  if (fmt === 'T20') return 'border-amber-200 bg-amber-50 text-amber-800';
  return 'border-slate-200 bg-slate-50 text-slate-600';
}

function LiveScoreCard({ match }: { match: LiveScoreMatchDto }) {
  const startLabel = match.matchState === 'UPCOMING' ? formatStartTime(match.dateTimeGMT) : null;

  return (
    <Link
      href={`/matches/${encodeURIComponent(match.id)}`}
      className="group block h-full min-w-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <article className="is-card flex h-full w-full min-w-0 flex-col justify-between gap-4 overflow-hidden p-4 transition group-hover:border-primary/45 group-hover:shadow-lg sm:p-5">
        <div className="min-w-0 space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {match.matchState === 'LIVE' ? (
              <Badge variant="danger" className="uppercase">
                <span
                  className="kb-live-dot h-1.5 w-1.5 rounded-full bg-[#DC2626]"
                  aria-hidden="true"
                />
                Live
              </Badge>
            ) : match.matchState === 'RESULT' ? (
              <Badge variant="outline" className="uppercase">
                Result
              </Badge>
            ) : (
              <Badge variant="secondary" className="uppercase">
                Upcoming
              </Badge>
            )}
            {match.isInternational ? (
              <span className="rounded-full bg-sapphire px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-white">
                INTL
              </span>
            ) : null}
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${formatBadgeTone(match.format)}`}
            >
              {match.format}
            </span>
            <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-600">
              {match.category}
            </span>
          </div>

          <h3 className="break-words text-sm font-bold leading-snug text-sapphire transition-colors group-hover:text-primary sm:text-base">
            {match.name}
          </h3>

          {match.scores.length > 0 ? (
            <div className="min-w-0 space-y-1.5 overflow-hidden rounded-xl border border-slate-100 bg-slate-50/80 p-3">
              {match.scores.map((s, idx) => (
                <div
                  key={`${match.id}-${idx}`}
                  className="flex min-w-0 items-baseline justify-between gap-2 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-slate-600">
                    {s.inning}
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-mono text-sm font-extrabold text-sapphire tabular-nums">
                    {s.rawText ? (
                      s.rawText
                    ) : (
                      <>
                        {s.runs}/{s.wickets}{' '}
                        <span className="text-[11px] font-medium text-slate-400">
                          ({s.overs} ov)
                        </span>
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-3 py-2.5 text-xs text-slate-500">
              <p className="break-words font-medium text-slate-700">
                {match.teams.length > 0 ? match.teams.join(' vs ') : 'Teams TBA'}
              </p>
              {startLabel ? (
                <p className="mt-0.5 font-mono text-[11px] text-primary">Starts {startLabel}</p>
              ) : null}
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-2 border-t border-slate-100 pt-3">
          <p className="break-words text-xs font-semibold text-primary">{match.status}</p>
          <div className="flex items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-1.5 text-[11px] text-slate-400">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate">{match.venue}</span>
            </p>
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-primary">
              Open
              <ArrowRight
                className="h-3 w-3 transition group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </span>
          </div>
        </div>
      </article>
    </Link>
  );
}

export function WorldLiveScoresSection() {
  const [stateFilter, setStateFilter] = useState<StateFilter>('ALL');
  const [scope, setScope] = useState<ScopeFilter>('ALL');
  const [format, setFormat] = useState<FormatFilter>('ALL');
  const [category, setCategory] = useState<CategoryFilter>('ALL');
  const [expanded, setExpanded] = useState(false);

  const query = useQuery({
    queryKey: queryKeys.liveScores.all(),
    queryFn: () => krikApi.getLiveScores(),
    refetchInterval: 5 * 60_000, // Backend caches in Redis for 15 min
    staleTime: 60_000,
  });

  const data = query.data;
  const allMatches = data?.matches ?? [];

  const counts = useMemo(
    () => ({
      all: allMatches.length,
      live: allMatches.filter((m) => m.matchState === 'LIVE').length,
      upcoming: allMatches.filter((m) => m.matchState === 'UPCOMING').length,
      result: allMatches.filter((m) => m.matchState === 'RESULT').length,
      intl: allMatches.filter((m) => m.isInternational).length,
    }),
    [allMatches],
  );

  const filteredMatches = useMemo(() => {
    return allMatches.filter((m) => {
      if (stateFilter !== 'ALL' && m.matchState !== stateFilter) return false;
      if (scope === 'INTERNATIONAL' && !m.isInternational) return false;
      if (scope === 'DOMESTIC' && m.isInternational) return false;
      if (format !== 'ALL' && m.format !== format) return false;
      if (category !== 'ALL' && m.category !== category) return false;
      return true;
    });
  }, [allMatches, stateFilter, scope, format, category]);

  const visibleMatches = expanded ? filteredMatches : filteredMatches.slice(0, PREVIEW_COUNT);
  const hasMore = filteredMatches.length > PREVIEW_COUNT;
  const age = formatAge(data?.updatedAt ?? null);

  return (
    <section aria-labelledby="world-live-heading" className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h2
            id="world-live-heading"
            className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-sapphire sm:text-xl"
          >
            <Globe className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            World Live Cricket
          </h2>
          <p className="text-xs text-slate-500">
            Live, upcoming &amp; recent international and domestic matches — Test, ODI &amp; T20
            (Men &amp; Women)
          </p>
        </div>

        {data?.enabled && age ? (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5">
              <Clock className="h-3 w-3" aria-hidden="true" />
              Updated {age}
              {data.stale ? ' (cached)' : ''}
            </span>
            {data.hitsUsedToday !== null && data.hitsLimit !== null ? (
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 tabular-nums">
                {data.hitsUsedToday}/{data.hitsLimit} hits
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Responsive Filter Controls */}
      {data?.enabled && allMatches.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {/* Status: All / Live / Upcoming / Results */}
          <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
            {(
              [
                ['ALL', `All (${counts.all})`],
                ['LIVE', `Live (${counts.live})`],
                ['UPCOMING', `Upcoming (${counts.upcoming})`],
                ['RESULT', `Results (${counts.result})`],
              ] as Array<[StateFilter, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => {
                  setStateFilter(val);
                  setExpanded(false);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  stateFilter === val
                    ? val === 'LIVE'
                      ? 'bg-[#DC2626] text-white shadow-sm'
                      : 'bg-primary text-white shadow-sm'
                    : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Scope: All / International / Domestic */}
          <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
            {(
              [
                ['ALL', 'All'],
                ['INTERNATIONAL', `International (${counts.intl})`],
                ['DOMESTIC', 'Domestic'],
              ] as Array<[ScopeFilter, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => {
                  setScope(val);
                  setExpanded(false);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  scope === val
                    ? 'bg-sapphire text-white shadow-sm'
                    : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Format: All / TEST / ODI / T20 */}
          <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
            {(['ALL', 'TEST', 'ODI', 'T20'] as FormatFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setFormat(f);
                  setExpanded(false);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  format === f
                    ? 'bg-blue-50 text-primary ring-1 ring-primary/30'
                    : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                }`}
              >
                {f === 'ALL' ? 'Formats' : f}
              </button>
            ))}
          </div>

          {/* Category: All / Men / Women */}
          <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
            {(['ALL', 'MEN', 'WOMEN'] as CategoryFilter[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setCategory(c);
                  setExpanded(false);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  category === c
                    ? 'bg-blue-50 text-primary ring-1 ring-primary/30'
                    : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                }`}
              >
                {c === 'ALL' ? 'All' : c === 'MEN' ? 'Men' : 'Women'}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {data?.stale && data.error ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-800">
          Showing last cached scores from CricketData.org ({data.error}).
        </p>
      ) : null}

      {query.isLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-44 rounded-2xl" />
          <Skeleton className="h-44 rounded-2xl" />
          <Skeleton className="h-44 rounded-2xl" />
        </div>
      ) : query.isError ? (
        <ErrorState
          message="Unable to load world live cricket scores right now."
          onRetry={() => void query.refetch()}
        />
      ) : !data?.enabled ? (
        <EmptyState
          title="Connect CricketData.org for real live matches"
          description="Set CRICKET_DATA_API_KEY on the API server (free 100 hits/day plan, Redis-cached) to display live, upcoming, and recent international Test, ODI, and T20 matches for Men & Women alongside the demo simulator."
        />
      ) : filteredMatches.length === 0 ? (
        <EmptyState
          title="No matches match your filters"
          description="Try clearing the status, scope, format, or category filter to see all available fixtures."
        />
      ) : (
        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {visibleMatches.map((match) => (
              <LiveScoreCard key={match.id} match={match} />
            ))}
          </div>
          {hasMore ? (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-xs font-bold text-sapphire shadow-sm transition hover:border-primary/40 hover:bg-blue-50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {expanded
                  ? `Show top ${PREVIEW_COUNT} matches`
                  : `Show all ${filteredMatches.length} matches`}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
