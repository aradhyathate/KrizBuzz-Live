'use client';

import { useGSAP } from '@gsap/react';
import { useQuery } from '@tanstack/react-query';
import gsap from 'gsap';
import { ArrowRight, MessageSquare, ShieldCheck, Target, Zap } from 'lucide-react';
import Link from 'next/link';
import { useRef } from 'react';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { WorldLiveScoresSection } from '@/components/matches/WorldLiveScoresSection';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { StadiumHeroScene } from '@/components/visual/StadiumHeroScene';
import { krikApi } from '@/lib/api';
import { ensureGsapRegistered, MOTION } from '@/lib/motion/gsap-registry';
import { queryKeys } from '@/lib/query-keys';

export default function HomePage() {
  const pageRef = useRef<HTMLDivElement | null>(null);
  const matchesQuery = useQuery({
    queryKey: queryKeys.matches.all(),
    queryFn: () => krikApi.listMatches(),
    refetchInterval: 10_000,
  });

  useGSAP(
    () => {
      ensureGsapRegistered();
      const mm = gsap.matchMedia();
      mm.add(MOTION.media.anyMotion, () => {
        gsap.fromTo(
          '.kb-hero-item',
          { opacity: 0, y: 14 },
          {
            opacity: 1,
            y: 0,
            duration: 0.42,
            stagger: 0.07,
            ease: MOTION.ease.snap,
            clearProps: 'transform',
          },
        );
        gsap.fromTo(
          '.kb-bento-card',
          { opacity: 0.92, y: 12 },
          {
            opacity: 1,
            y: 0,
            duration: 0.4,
            stagger: 0.06,
            ease: MOTION.ease.snap,
            clearProps: 'transform',
          },
        );
      });
      return () => mm.revert();
    },
    { scope: pageRef },
  );

  const matches = matchesQuery.data?.matches ?? [];
  const featured = matches[0];

  return (
    <div ref={pageRef} className="container min-w-0 space-y-8 overflow-x-clip py-5 sm:space-y-10 sm:py-10">
      {/* Royal India Sapphire Flagship Hero */}
      <section className="is-hero relative overflow-hidden p-5 sm:p-10 lg:p-12">
        <svg
          className="pointer-events-none absolute right-0 top-0 h-full w-3/5 opacity-[0.13]"
          viewBox="0 0 600 420"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <ellipse cx="380" cy="230" rx="280" ry="180" fill="none" stroke="white" strokeWidth="1.2" />
          <ellipse
            cx="380"
            cy="230"
            rx="145"
            ry="90"
            fill="none"
            stroke="white"
            strokeDasharray="5 6"
            strokeWidth="1"
          />
          <path d="M 180 280 Q 340 50 530 210" fill="none" stroke="#FCD34D" strokeWidth="2.4" />
          <circle cx="530" cy="210" r="6" fill="#FCD34D" />
        </svg>

        <div className="relative grid min-w-0 grid-cols-1 items-center gap-6 sm:gap-8 lg:grid-cols-12">
          <div className="min-w-0 space-y-4 sm:space-y-5 lg:col-span-7">
            <div className="kb-hero-item inline-flex max-w-full items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-blue-100">
              <span className="kb-live-dot h-2 w-2 shrink-0 rounded-full bg-red-400" aria-hidden="true" />
              <span className="truncate">
                {featured
                  ? `${featured.title} · ${featured.status.replace('_', ' ')}`
                  : 'Live Cricket Broadcast Centre'}
              </span>
            </div>

            <h1 className="kb-hero-item font-score text-4xl font-extrabold uppercase leading-[0.95] tracking-tight text-white sm:text-6xl">
              Every ball, live in{' '}
              <span className="text-amber-300">under a second.</span>
            </h1>

            <p className="kb-hero-item max-w-xl text-sm leading-relaxed text-blue-100/85 sm:text-base">
              Built for mobile-first cricket fans with sequence-safe WebSocket replay, over
              predictions, async AI commentary, moderated chat, and SQL-grounded match Q&amp;A.
            </p>

            <div className="kb-hero-item flex flex-col gap-2.5 pt-1 sm:flex-row sm:flex-wrap sm:gap-3">
              <Button
                asChild
                size="lg"
                className="w-full bg-white font-bold text-sapphire shadow-lg hover:bg-blue-50 sm:w-auto"
              >
                <Link href="/matches/demo">
                  Open Live Match Centre
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="w-full border-white/25 bg-white/10 text-white hover:border-white/40 hover:bg-white/20 hover:text-white sm:w-auto"
              >
                <Link href="/login">Sign in to Predict &amp; Chat</Link>
              </Button>
            </div>
          </div>

          {/* Crisp Floating Score Card + Live 3D Trajectory */}
          <div className="kb-hero-item w-full min-w-0 space-y-3 lg:col-span-5">
            <div className="w-full min-w-0 overflow-hidden rounded-2xl bg-white p-4 text-slate-900 shadow-2xl sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-0.5 font-bold uppercase tracking-wide text-[#DC2626]">
                  <span className="kb-live-dot h-1.5 w-1.5 rounded-full bg-[#DC2626]" aria-hidden="true" />
                  {featured?.status.replace('_', ' ') ?? 'Ready'}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                  SEQ #{featured?.currentSeq ?? 0}
                </span>
              </div>

              {featured ? (
                <div className="mt-4 flex min-w-0 flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sapphire text-xs font-extrabold text-white sm:h-11 sm:w-11">
                      {featured.scorecard?.battingTeam ?? featured.shortA}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-slate-500">
                        {featured.shortA} vs {featured.shortB}
                      </p>
                      <p className="flex flex-wrap items-baseline gap-x-2 font-score text-3xl font-extrabold leading-none text-sapphire tabular-nums sm:text-4xl">
                        <span>
                          {featured.scorecard
                            ? `${featured.scorecard.runs}/${featured.scorecard.wickets}`
                            : '0/0'}
                        </span>
                        <span className="font-mono text-xs font-medium text-slate-400 sm:text-sm">
                          ({featured.scorecard?.overs ?? '0.0'} ov)
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      CRR
                    </p>
                    <p className="font-mono text-base font-bold text-primary tabular-nums">
                      {featured.scorecard ? featured.scorecard.runRate.toFixed(2) : '0.00'}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="mt-4 text-sm text-slate-500">
                  Connecting to live fixture feed…
                </p>
              )}

              <div className="mt-4 h-[112px] w-full overflow-hidden rounded-xl border border-slate-100 bg-sapphire-deep">
                <StadiumHeroScene
                  seq={featured?.currentSeq ?? 0}
                  eventCode={featured?.status === 'LIVE' ? '4' : null}
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Live Fixtures */}
      <section aria-labelledby="live-matches-heading" className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="live-matches-heading" className="text-lg font-extrabold tracking-tight text-sapphire sm:text-xl">
            Live Fixtures
          </h2>
          <span className="font-mono text-xs text-slate-400">Auto-refreshed every 10s</span>
        </div>

        {matchesQuery.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-36 rounded-2xl" />
            <Skeleton className="h-36 rounded-2xl" />
          </div>
        ) : matchesQuery.isError ? (
          <ErrorState
            message="Unable to load live matches from the API."
            onRetry={() => void matchesQuery.refetch()}
          />
        ) : matches.length === 0 ? (
          <EmptyState
            title="No matches scheduled"
            description="Seed the demo match on the API server to begin streaming deliveries."
          />
        ) : (
          <div className="grid gap-4">
            {matches.map((match) => (
              <Link
                key={match.id}
                href={`/matches/${encodeURIComponent(match.id)}`}
                className="group block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="is-card flex flex-col justify-between gap-4 p-5 transition-all hover:border-primary/40 hover:shadow-lg sm:flex-row sm:items-center sm:p-6">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={match.status === 'LIVE' ? 'danger' : 'secondary'}
                        className="uppercase"
                      >
                        {match.status === 'LIVE' ? (
                          <span className="kb-live-dot h-1.5 w-1.5 rounded-full bg-[#DC2626]" aria-hidden="true" />
                        ) : null}
                        {match.status.replace('_', ' ')}
                      </Badge>
                      <span className="text-xs font-medium text-slate-500">{match.venue}</span>
                    </div>
                    <h3 className="text-lg font-bold text-sapphire transition-colors group-hover:text-primary">
                      {match.title}
                    </h3>
                    <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                      Cycle {match.currentCycle} · seq #{match.currentSeq}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-6 sm:justify-end">
                    <div className="sm:text-right">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        {match.scorecard?.battingTeam ?? match.shortA}
                      </p>
                      <p className="font-score text-4xl font-extrabold leading-none text-sapphire tabular-nums">
                        {match.scorecard
                          ? `${match.scorecard.runs}/${match.scorecard.wickets}`
                          : '0/0'}
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                        Overs {match.scorecard?.overs ?? '0.0'} · CRR{' '}
                        {match.scorecard ? match.scorecard.runRate.toFixed(2) : '0.00'}
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-blue-50 px-4 py-2.5 text-xs font-bold text-primary transition group-hover:bg-primary group-hover:text-white">
                      Watch live
                      <ArrowRight
                        className="h-3.5 w-3.5 transition group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Real World Cricket Scores (Men & Women: Test, ODI, T20 via CricketData.org) */}
      <WorldLiveScoresSection />

      {/* Asymmetric Daylight Bento Showcase */}
      <section aria-labelledby="features-heading" className="kb-bento-grid grid min-w-0 grid-cols-1 gap-4 md:grid-cols-12">
        <h2 id="features-heading" className="sr-only">
          Platform capabilities
        </h2>

        <div className="kb-bento-card is-card flex flex-col justify-between gap-5 p-6 md:col-span-7">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary">
              <Target className="h-3.5 w-3.5" aria-hidden="true" />
              Over Predictions
            </span>
            <h3 className="text-xl font-extrabold text-sapphire">
              Lock your read before every over begins
            </h3>
            <p className="text-sm text-slate-500">
              Predict the exact runs bucket server-side with atomic locking at ball one. Exact hits
              score 10 points, adjacent buckets score 3 points.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3 text-center text-sm font-bold">
            <div className="rounded-xl border border-slate-200 bg-slate-50 py-3 text-slate-700">
              0–5 runs
            </div>
            <div className="rounded-xl border border-primary bg-primary py-3 text-white shadow-sm">
              6–10 runs
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 py-3 text-slate-700">
              11+ runs
            </div>
          </div>
        </div>

        <div className="kb-bento-card is-card space-y-3 p-6 md:col-span-5">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Grounded Match AI
          </span>
          <h3 className="text-xl font-extrabold text-sapphire">Zero hallucinated stats</h3>
          <p className="text-sm text-slate-500">
            Intent-only LLM classification executes allowlisted PostgreSQL queries and refuses
            questions outside stored live match data.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Badge variant="default">Text + Voice Ask</Badge>
            <Badge variant="warning">3-Highlight Summary</Badge>
          </div>
        </div>

        <div className="kb-bento-card is-card space-y-2 p-6 md:col-span-6">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-sapphire">
            <Zap className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
            Sub-Second Fan-Out &amp; Replay
          </span>
          <p className="text-sm leading-relaxed text-slate-500">
            Native WebSockets over Redis Pub/Sub keep every client synced under a second.
            Reconnecting fans catch every missed delivery strictly in order by sequence number.
          </p>
        </div>

        <div className="kb-bento-card is-card space-y-2 p-6 md:col-span-6">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-sapphire">
            <MessageSquare className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Moderated Fan Chat &amp; PWA
          </span>
          <p className="text-sm leading-relaxed text-slate-500">
            Real-time match rooms protected by shared Redis rate limits (5 msgs / 10s) and AI
            moderation, plus wicket Web Push alerts and an offline cached scorecard.
          </p>
        </div>
      </section>
    </div>
  );
}
