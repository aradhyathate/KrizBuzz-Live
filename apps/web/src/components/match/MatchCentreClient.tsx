'use client';

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { AskMatchPanel } from '@/components/ask/AskMatchPanel';
import { ChatPanel } from '@/components/chat/ChatPanel';
import { ErrorState } from '@/components/common/StateViews';
import { BallFeed } from '@/components/feed/BallFeed';
import { LeaderboardPanel } from '@/components/leaderboard/LeaderboardPanel';
import { PredictionPanel } from '@/components/predictions/PredictionPanel';
import { OfflineScoreBanner } from '@/components/pwa/OfflineScoreBanner';
import { PushToggle } from '@/components/pwa/PushToggle';
import { ScoreboardHero } from '@/components/scoreboard/ScoreboardHero';
import { Skeleton } from '@/components/ui/skeleton';
import { useMatchSocket } from '@/hooks/useMatchSocket';
import { useOfflineScore } from '@/hooks/useOfflineScore';
import { krikApi } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';

type MobileTab = 'feed' | 'predict' | 'chat' | 'ask';

const TABS: Array<{ id: MobileTab; label: string }> = [
  { id: 'feed', label: 'Feed' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask AI' },
];

export function MatchCentreClient({ matchId }: { matchId: string }) {
  const [tab, setTab] = useState<MobileTab>('feed');

  const matchQuery = useQuery({
    queryKey: queryKeys.matches.detail(matchId),
    queryFn: () => krikApi.getMatch(matchId),
  });

  const recentSince = matchQuery.data?.match.currentSeq
    ? Math.max(0, matchQuery.data.match.currentSeq - 60)
    : 0;

  const ballsQuery = useQuery({
    queryKey: [...queryKeys.matches.balls(matchId), recentSince],
    queryFn: () => krikApi.getBalls(matchId, recentSince, 100),
    enabled: Boolean(matchQuery.data),
  });

  const summariesQuery = useQuery({
    queryKey: queryKeys.matches.summaries(matchId),
    queryFn: () => krikApi.getSummaries(matchId),
  });

  const initialBallsDesc = useMemo(
    () => [...(ballsQuery.data?.balls ?? [])].sort((a, b) => b.seq - a.seq),
    [ballsQuery.data?.balls],
  );

  const socket = useMatchSocket(
    matchId,
    initialBallsDesc,
    matchQuery.data?.match.currentSeq ?? 0,
    matchQuery.data?.match.scorecard ?? null,
  );

  const offline = useOfflineScore({
    matchId,
    title: matchQuery.data?.match.title,
    venue: matchQuery.data?.match.venue,
    scorecard: socket.scorecard ?? matchQuery.data?.match.scorecard ?? null,
    lastSeq: socket.lastSeq,
  });

  const allSummaries = useMemo(() => {
    const merged = [...socket.liveSummaries];
    for (const s of summariesQuery.data?.summaries ?? []) {
      if (!merged.some((m) => m.cycle === s.cycle && m.innings === s.innings)) {
        merged.push({
          cycle: s.cycle,
          innings: s.innings,
          summaryText: s.summaryText,
          highlights: (s.highlights.length === 3
            ? s.highlights
            : [s.highlights[0] ?? '', s.highlights[1] ?? '', s.highlights[2] ?? '']) as [
            string,
            string,
            string,
          ],
        });
      }
    }
    return merged;
  }, [socket.liveSummaries, summariesQuery.data?.summaries]);

  if (matchQuery.isLoading) {
    return (
      <div className="container space-y-5 py-6">
        <Skeleton className="h-44 w-full rounded-2xl" />
        <div className="grid gap-5 lg:grid-cols-12">
          <Skeleton className="h-96 rounded-2xl lg:col-span-5" />
          <Skeleton className="h-96 rounded-2xl lg:col-span-3" />
          <Skeleton className="h-96 rounded-2xl lg:col-span-4" />
        </div>
      </div>
    );
  }

  if (matchQuery.isError || !matchQuery.data) {
    return (
      <div className="container space-y-4 py-10">
        {!offline.isOnline || offline.cached ? (
          <OfflineScoreBanner cached={offline.cached} />
        ) : null}
        <ErrorState
          message="Could not load match data. Make sure the API server is running."
          onRetry={() => void matchQuery.refetch()}
        />
      </div>
    );
  }

  const match = matchQuery.data.match;
  const activeScorecard = socket.scorecard ?? match.scorecard;
  const activeInnings: 1 | 2 = activeScorecard?.inningsNumber ?? match.currentInnings;
  const activeOver = activeScorecard ? Math.floor(activeScorecard.legalBalls / 6) + 1 : 1;

  return (
    <div className="container space-y-5 py-5 sm:py-6">
      {!offline.isOnline || socket.status === 'offline' ? (
        <OfflineScoreBanner cached={offline.cached} />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-500">
          <span
            className={`h-2 w-2 rounded-full ${offline.isOnline ? 'bg-emerald-500' : 'bg-amber-500'}`}
            aria-hidden="true"
          />
          {offline.isOnline ? 'Connected to live match centre' : 'Showing cached snapshot'}
        </span>
        <PushToggle matchId={matchId} />
      </div>

      <ScoreboardHero
        title={match.title}
        venue={match.venue}
        teamA={match.teamA}
        teamB={match.teamB}
        matchStatus={match.status}
        scorecard={activeScorecard}
        lastBall={socket.lastBall}
        lastBallReplayed={socket.lastBallReplayed}
        recentBalls={socket.balls}
        seq={socket.lastSeq}
        cycle={socket.cycle ?? match.currentCycle}
        wsStatus={socket.status}
        onReconnect={socket.reconnectNow}
      />

      {/* Crisp floating mobile pill tab switcher (< 768px) */}
      <div
        role="tablist"
        aria-label="Match centre sections"
        className="grid grid-cols-4 gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm md:hidden"
      >
        {TABS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`rounded-lg px-2 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                active
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Responsive layout (single DOM instance per panel):
          - Mobile (< md): single tabbed column
          - Tablet / small laptop (md..xl): 2-col top (Feed + Predict/Board) & 2-col bottom (Chat + Ask AI)
          - Desktop (>= xl): full 3-column studio control room */}
      <div className="grid min-w-0 items-start gap-5 md:grid-cols-12">
        <div
          className={`min-w-0 space-y-5 md:col-span-7 xl:col-span-5 ${
            tab === 'feed' ? 'block' : 'hidden md:block'
          }`}
        >
          <BallFeed
            balls={socket.balls}
            commentaryMap={socket.commentaryMap}
            summaries={allSummaries}
          />
        </div>

        <div
          className={`min-w-0 space-y-5 md:col-span-5 xl:col-span-3 ${
            tab === 'predict' ? 'block' : 'hidden md:block'
          }`}
        >
          <PredictionPanel
            matchId={matchId}
            currentInnings={activeInnings}
            currentOver={activeOver}
            oversPerInnings={match.oversPerInnings}
            predictionSignal={socket.lastPredictionSignal}
          />
          <LeaderboardPanel matchId={matchId} liveLeaderboard={socket.liveLeaderboard} />
        </div>

        <div
          className={`grid min-w-0 gap-5 md:col-span-12 md:grid-cols-2 xl:col-span-4 xl:grid-cols-1 ${
            tab === 'chat' || tab === 'ask' ? 'block' : 'hidden md:grid'
          }`}
        >
          <div className={`min-w-0 ${tab === 'ask' ? 'hidden md:block' : 'block'}`}>
            <ChatPanel matchId={matchId} liveMessages={socket.liveChat} />
          </div>
          <div className={`min-w-0 ${tab === 'chat' ? 'hidden md:block' : 'block'}`}>
            <AskMatchPanel matchId={matchId} />
          </div>
        </div>
      </div>
    </div>
  );
}
