'use client';

import { useGSAP } from '@gsap/react';
import type { BallDto, ScorecardDto } from '@krikbuzz/contracts';
import gsap from 'gsap';
import { useRef } from 'react';
import { ConnectionBadge } from '@/components/common/ConnectionBadge';
import { Badge } from '@/components/ui/badge';
import { StadiumHeroScene } from '@/components/visual/StadiumHeroScene';
import { useQuickToTilt } from '@/hooks/useMotion';
import type { ConnectionState } from '@/hooks/useMatchSocket';
import { ensureGsapRegistered, MOTION } from '@/lib/motion/gsap-registry';

function deliveryChipTone(code: string): string {
  if (code === 'W') return 'border-red-500/50 bg-red-500/20 text-red-200';
  if (code === '6') return 'border-amber-400/50 bg-amber-400/20 text-amber-200';
  if (code === '4') return 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200';
  if (code.includes('Wd') || code.includes('Nb')) {
    return 'border-sky-400/40 bg-sky-500/15 text-sky-200';
  }
  return 'border-border bg-secondary/70 text-foreground';
}

export function ScoreboardHero({
  title,
  venue,
  teamA,
  teamB,
  matchStatus,
  scorecard,
  lastBall,
  lastBallReplayed = false,
  recentBalls,
  seq,
  cycle,
  wsStatus,
  onReconnect,
}: {
  title: string;
  venue: string;
  teamA: string;
  teamB: string;
  matchStatus: string;
  scorecard: ScorecardDto | null;
  lastBall: BallDto | null;
  lastBallReplayed?: boolean;
  recentBalls: BallDto[];
  seq: number;
  cycle: number | null;
  wsStatus: ConnectionState;
  onReconnect: () => void;
}) {
  const heroRef = useRef<HTMLElement | null>(null);
  const scoreRef = useRef<HTMLSpanElement | null>(null);
  const eventBannerRef = useRef<HTMLDivElement | null>(null);
  const sweepRef = useRef<HTMLDivElement | null>(null);

  useQuickToTilt(heroRef, 1.8);

  // Scoreboard tick & WS-driven boundary/wicket choreography (suppressed on replay)
  useGSAP(
    () => {
      ensureGsapRegistered();
      if (!lastBall || lastBallReplayed) return;

      const mm = gsap.matchMedia();
      mm.add(MOTION.media.anyMotion, () => {
        if (scoreRef.current) {
          gsap.fromTo(
            scoreRef.current,
            { scale: 1.06, opacity: 0.85 },
            { scale: 1, opacity: 1, duration: MOTION.dur.ui, ease: MOTION.ease.snap },
          );
        }

        const isBigEvent =
          lastBall.eventCode === '4' || lastBall.eventCode === '6' || lastBall.eventCode === 'W';

        if (isBigEvent && eventBannerRef.current && sweepRef.current) {
          const tl = gsap.timeline();
          tl.fromTo(
            sweepRef.current,
            { xPercent: -100, opacity: 0.55 },
            { xPercent: 100, opacity: 0, duration: MOTION.dur.event, ease: 'power2.out' },
            0,
          ).fromTo(
            eventBannerRef.current,
            { scale: 0.75, opacity: 0, y: 6 },
            { scale: 1, opacity: 1, y: 0, duration: 0.28, ease: MOTION.ease.impact },
            0,
          );
        }
      });

      return () => mm.revert();
    },
    { scope: heroRef, dependencies: [lastBall?.seq, lastBallReplayed] },
  );

  // Innings / cycle transition visual reset cue
  useGSAP(
    () => {
      ensureGsapRegistered();
      if (!scorecard) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION.media.anyMotion, () => {
        gsap.fromTo(
          heroRef.current,
          { opacity: 0.88 },
          { opacity: 1, duration: 0.35, ease: MOTION.ease.snap },
        );
      });
      return () => mm.revert();
    },
    { scope: heroRef, dependencies: [cycle, scorecard?.inningsNumber] },
  );

  const overStrip = recentBalls.slice(0, 6).reverse();
  const bannerLabel =
    lastBall && !lastBallReplayed
      ? lastBall.eventCode === 'W'
        ? 'WICKET'
        : lastBall.eventCode === '6'
          ? 'SIX!'
          : lastBall.eventCode === '4'
            ? 'FOUR!'
            : null
      : null;

  const sweepColor =
    lastBall?.eventCode === 'W'
      ? 'from-transparent via-red-500/35 to-transparent'
      : lastBall?.eventCode === '6'
        ? 'from-transparent via-amber-400/35 to-transparent'
        : 'from-transparent via-emerald-400/35 to-transparent';

  return (
    <section
      ref={heroRef}
      aria-label="Live scoreboard"
      className="relative overflow-hidden rounded-2xl border border-border/80 bg-gradient-to-br from-slate-900 via-card to-slate-950 p-4 shadow-xl will-change-transform sm:p-6"
    >
      <div
        ref={sweepRef}
        className={`pointer-events-none absolute inset-0 bg-gradient-to-r opacity-0 ${sweepColor}`}
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/10 blur-3xl"
        aria-hidden="true"
      />

      <div className="relative grid gap-4 md:grid-cols-12 md:items-center">
        <div className="flex flex-col gap-4 md:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-foreground sm:text-base">
                {title}
              </h1>
              <p className="truncate text-xs text-muted-foreground">{venue}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="font-mono text-[11px] tabular-nums">
                SEQ #{seq}
              </Badge>
              {cycle ? (
                <Badge variant="outline" className="font-mono text-[11px] tabular-nums">
                  C{cycle}
                </Badge>
              ) : null}
              <ConnectionBadge status={wsStatus} onReconnect={onReconnect} />
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div aria-live="polite" aria-atomic="true">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-widest text-primary">
                  {scorecard?.battingTeam ?? teamA}
                </span>
                <span className="text-xs text-muted-foreground">
                  vs {scorecard?.bowlingTeam ?? teamB}
                </span>
                <Badge variant="secondary" className="text-[10px] uppercase">
                  {matchStatus.replace('_', ' ')}
                </Badge>
                {bannerLabel ? (
                  <div ref={eventBannerRef}>
                    <Badge
                      variant={
                        lastBall?.eventCode === 'W'
                          ? 'danger'
                          : lastBall?.eventCode === '6'
                            ? 'warning'
                            : 'default'
                      }
                      className="font-extrabold uppercase tracking-wider"
                    >
                      {bannerLabel}
                    </Badge>
                  </div>
                ) : null}
              </div>
              <div className="mt-1 flex items-baseline gap-3">
                <span
                  ref={scoreRef}
                  className="inline-block origin-left text-4xl font-black tracking-tight text-foreground tabular-nums sm:text-5xl"
                >
                  {scorecard ? `${scorecard.runs}/${scorecard.wickets}` : '0/0'}
                </span>
                <span className="text-lg font-semibold text-muted-foreground tabular-nums">
                  ({scorecard?.overs ?? '0.0'} ov)
                </span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 rounded-xl border border-border/60 bg-background/45 px-3 py-2 text-center sm:min-w-[250px]">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  CRR
                </div>
                <div className="text-sm font-bold text-foreground tabular-nums">
                  {scorecard ? scorecard.runRate.toFixed(2) : '0.00'}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Extras
                </div>
                <div className="text-sm font-bold text-foreground tabular-nums">
                  {scorecard?.extras ?? 0}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {scorecard?.targetRuns ? 'Target' : 'Innings'}
                </div>
                <div className="text-sm font-bold text-primary tabular-nums">
                  {scorecard?.targetRuns ?? scorecard?.inningsNumber ?? 1}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span className="text-muted-foreground">
                Striker:{' '}
                <strong className="font-semibold text-foreground">
                  {lastBall?.striker.name ?? '—'}
                </strong>
              </span>
              <span className="text-muted-foreground">
                Bowler:{' '}
                <strong className="font-semibold text-foreground">
                  {lastBall?.bowler.name ?? '—'}
                </strong>
              </span>
            </div>

            <div className="flex items-center gap-1.5" aria-label="Recent deliveries">
              {overStrip.length === 0 ? (
                <span className="text-xs text-muted-foreground">Waiting for first ball…</span>
              ) : (
                overStrip.map((ball) => (
                  <span
                    key={ball.seq}
                    className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-md border px-1.5 font-mono text-xs font-bold tabular-nums ${deliveryChipTone(ball.eventCode)}`}
                    title={`${ball.overLabel}: ${ball.eventCode}`}
                  >
                    {ball.eventCode}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="h-[136px] w-full md:col-span-4 md:h-[172px]">
          <StadiumHeroScene
            seq={lastBall?.seq ?? 0}
            eventCode={lastBall?.eventCode ?? null}
            replayed={lastBallReplayed}
          />
        </div>
      </div>
    </section>
  );
}
