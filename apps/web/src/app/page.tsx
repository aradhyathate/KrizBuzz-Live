'use client';

import { useGSAP } from '@gsap/react';
import { useQuery } from '@tanstack/react-query';
import gsap from 'gsap';
import { ArrowRight, Bot, MessageSquare, Radio, Target, Zap } from 'lucide-react';
import Link from 'next/link';
import { useRef } from 'react';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { StadiumHeroScene } from '@/components/visual/StadiumHeroScene';
import { krikApi } from '@/lib/api';
import { ensureGsapRegistered, MOTION } from '@/lib/motion/gsap-registry';
import { queryKeys } from '@/lib/query-keys';

const HIGHLIGHTS = [
  {
    icon: Zap,
    title: 'Sub-Second Fan-Out',
    description: 'Native WebSockets over Redis Pub/Sub with zero-gap replay on reconnect.',
  },
  {
    icon: Target,
    title: 'Over Predictions',
    description: 'Predict 0–5, 6–10, or 11+ runs every over with instant server-enforced scoring.',
  },
  {
    icon: MessageSquare,
    title: 'Moderated Fan Chat',
    description: 'Live room chat protected by shared Redis rate limits and AI moderation.',
  },
  {
    icon: Bot,
    title: 'Grounded Match AI',
    description: 'Async commentary, 3-highlight summaries, and zero-hallucination DB Q&A.',
  },
];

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
          { opacity: 0, y: 16 },
          {
            opacity: 1,
            y: 0,
            duration: 0.45,
            stagger: 0.08,
            ease: MOTION.ease.snap,
            clearProps: 'transform',
          },
        );
        gsap.fromTo(
          '.kb-feature-card',
          { opacity: 0, y: 18 },
          {
            opacity: 1,
            y: 0,
            duration: 0.4,
            stagger: 0.07,
            ease: MOTION.ease.snap,
            clearProps: 'transform',
            scrollTrigger: {
              trigger: '.kb-features-grid',
              start: 'top 90%',
              once: true,
            },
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
    <div ref={pageRef} className="container space-y-10 py-8 sm:py-12">
      <section className="relative overflow-hidden rounded-3xl border border-border/80 bg-gradient-to-br from-slate-900 via-card to-slate-950 p-6 shadow-2xl sm:p-10">
        <div
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-primary/15 blur-3xl"
          aria-hidden="true"
        />
        <div className="relative grid items-center gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="kb-hero-item">
              <Badge variant="default" className="uppercase tracking-wider">
                <Radio className="h-3 w-3" aria-hidden="true" />
                Live Broadcast Experience
              </Badge>
            </div>
            <h1 className="kb-hero-item text-3xl font-black tracking-tight text-foreground sm:text-5xl">
              Every ball, every run, <span className="text-primary">live in under a second.</span>
            </h1>
            <p className="kb-hero-item text-sm text-muted-foreground sm:text-base">
              Built for mobile-first cricket fans with sequence-safe replay, over predictions, AI
              commentary, moderated chat, and verified match Q&amp;A.
            </p>
            <div className="kb-hero-item flex flex-wrap gap-3 pt-1">
              <Button asChild size="lg">
                <Link href="/matches/demo">
                  Open Live Match Centre
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button asChild variant="outline" size="lg">
                <Link href="/login">Sign in to Predict &amp; Chat</Link>
              </Button>
            </div>
          </div>
          <div className="kb-hero-item h-[180px] w-full sm:h-[220px] lg:col-span-5">
            <StadiumHeroScene
              seq={featured?.currentSeq ?? 0}
              eventCode={featured?.status === 'LIVE' ? '4' : null}
            />
          </div>
        </div>
      </section>

      <section aria-labelledby="live-matches-heading" className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="live-matches-heading" className="text-xl font-bold tracking-tight">
            Matches
          </h2>
          <span className="text-xs text-muted-foreground">Auto-refreshed from API</span>
        </div>

        {matchesQuery.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-40 rounded-2xl" />
            <Skeleton className="h-40 rounded-2xl" />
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
          <div className="grid gap-4 md:grid-cols-2">
            {matches.map((match) => (
              <Link
                key={match.id}
                href={`/matches/${encodeURIComponent(match.id)}`}
                className="group block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Card className="h-full border-border/80 bg-card/90 transition hover:border-primary/60">
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <Badge
                        variant={match.status === 'LIVE' ? 'default' : 'secondary'}
                        className="uppercase"
                      >
                        {match.status.replace('_', ' ')}
                      </Badge>
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        seq #{match.currentSeq}
                      </span>
                    </div>
                    <CardTitle className="pt-1 text-lg group-hover:text-primary">
                      {match.title}
                    </CardTitle>
                    <CardDescription>{match.venue}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex items-end justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        {match.scorecard?.battingTeam ?? match.shortA}
                      </p>
                      <p className="text-3xl font-black text-foreground tabular-nums">
                        {match.scorecard
                          ? `${match.scorecard.runs}/${match.scorecard.wickets}`
                          : '0/0'}
                        <span className="ml-2 text-sm font-medium text-muted-foreground">
                          ({match.scorecard?.overs ?? '0.0'} ov)
                        </span>
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                      Watch live
                      <ArrowRight
                        className="h-3.5 w-3.5 transition group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section
        aria-labelledby="features-heading"
        className="kb-features-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <h2 id="features-heading" className="sr-only">
          Platform capabilities
        </h2>
        {HIGHLIGHTS.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.title} className="kb-feature-card border-border/70 bg-card/70">
              <CardHeader className="pb-2">
                <span className="mb-2 flex h-9 w-9 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <CardTitle className="text-base">{item.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-xs leading-relaxed text-muted-foreground">{item.description}</p>
              </CardContent>
            </Card>
          );
        })}
      </section>
    </div>
  );
}
