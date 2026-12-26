'use client';

import { useGSAP } from '@gsap/react';
import type { LeaderboardEntryDto } from '@krikbuzz/contracts';
import { useQuery } from '@tanstack/react-query';
import gsap from 'gsap';
import { Trophy } from 'lucide-react';
import { useRef } from 'react';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { krikApi } from '@/lib/api';
import { ensureGsapRegistered, MOTION } from '@/lib/motion/gsap-registry';
import { queryKeys } from '@/lib/query-keys';

export function LeaderboardPanel({
  matchId,
  liveLeaderboard,
}: {
  matchId: string;
  liveLeaderboard: LeaderboardEntryDto[] | null;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const query = useQuery({
    queryKey: queryKeys.matches.leaderboard(matchId),
    queryFn: () => krikApi.getLeaderboard(matchId),
  });

  const rows = liveLeaderboard ?? query.data?.leaderboard ?? [];
  const signature = rows.map((r) => `${r.userId}:${r.points}`).join('|');

  useGSAP(
    () => {
      ensureGsapRegistered();
      if (rows.length === 0) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION.media.anyMotion, () => {
        gsap.fromTo(
          '.kb-lb-row',
          { opacity: 0.78, y: 5 },
          {
            opacity: 1,
            y: 0,
            duration: MOTION.dur.ui,
            stagger: 0.03,
            ease: MOTION.ease.snap,
            clearProps: 'transform',
          },
        );
      });
      return () => mm.revert();
    },
    { scope: listRef, dependencies: [signature] },
  );

  return (
    <Card>
      <CardHeader className="border-b border-slate-100 pb-3.5">
        <CardTitle className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-amber-500" aria-hidden="true" />
          Live Leaderboard
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-4">
        {query.isLoading && rows.length === 0 ? (
          <div className="space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : query.isError && rows.length === 0 ? (
          <ErrorState message="Failed to load leaderboard." onRetry={() => void query.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            title="Board is wide open"
            description="Points appear here automatically as soon as the first predicted over completes."
          />
        ) : (
          <div
            ref={listRef}
            className="space-y-1.5"
            role="list"
            aria-label="Prediction leaderboard"
          >
            {rows.map((entry) => (
              <div
                key={entry.userId}
                role="listitem"
                className={`kb-lb-row flex items-center justify-between rounded-xl px-2.5 py-2 text-sm ${
                  entry.rank === 1 ? 'bg-amber-50/80 ring-1 ring-amber-200/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-extrabold tabular-nums ${
                      entry.rank === 1
                        ? 'bg-amber-200 text-amber-900'
                        : entry.rank === 2
                          ? 'bg-slate-200 text-slate-700'
                          : entry.rank === 3
                            ? 'bg-orange-100 text-orange-800'
                            : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {entry.rank}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-slate-900 sm:text-sm">
                      {entry.name}
                    </p>
                    <p className="text-[10px] text-slate-400 tabular-nums">
                      {entry.exactHits} exact · {entry.adjacentHits} close
                    </p>
                  </div>
                </div>
                <span className="shrink-0 font-mono text-xs font-extrabold text-sapphire tabular-nums sm:text-sm">
                  {entry.points} pts
                </span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
