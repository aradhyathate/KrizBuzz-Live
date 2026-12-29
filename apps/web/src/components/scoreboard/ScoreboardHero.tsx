'use client';

import { useGSAP } from '@gsap/react';
import type { BallDto, ScorecardDto } from '@krikbuzz/contracts';
import gsap from 'gsap';
import { useRef } from 'react';
import { ConnectionBadge } from '@/components/common/ConnectionBadge';
import { StadiumHeroScene } from '@/components/visual/StadiumHeroScene';
import { useQuickToTilt } from '@/hooks/useMotion';
import type { ConnectionState } from '@/hooks/useMatchSocket';
import { ensureGsapRegistered, MOTION } from '@/lib/motion/gsap-registry';

function deliveryChipTone(code: string): string {
  if (code === 'W') return 'bg-[#DC2626] text-white border-[#EF4444]';
  if (code === '6') return 'bg-[#D97706] text-white border-[#F59E0B]';
  if (code === '4') return 'bg-[#16A34A] text-white border-[#22C55E]';
  if (code.includes('Wd') || code.includes('Nb')) {
    return 'bg-[#0284C7] text-white border-[#38BDF8]';
  }
  return 'bg-white/15 text-white border-white/20';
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
  emptyStripLabel = 'Waiting for first delivery…',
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
  emptyStripLabel?: string;
}) {
  const heroRef = useRef<HTMLElement | null>(null);
  const scoreRef = useRef<HTMLSpanElement | null>(null);
  const eventBannerRef = useRef<HTMLDivElement | null>(null);
  const sweepRef = useRef<HTMLDivElement | null>(null);

  useQuickToTilt(heroRef, 1.5);

  useGSAP(
    () => {
      ensureGsapRegistered();
      if (!lastBall || lastBallReplayed) return;

      const mm = gsap.matchMedia();
      mm.add(MOTION.media.anyMotion, () => {
        if (scoreRef.current) {
          gsap.fromTo(
            scoreRef.current,
            { scale: 1.07, opacity: 0.85 },
            { scale: 1, opacity: 1, duration: MOTION.dur.ui, ease: MOTION.ease.snap },
          );
        }

        const isBigEvent =
          lastBall.eventCode === '4' || lastBall.eventCode === '6' || lastBall.eventCode === 'W';

        if (isBigEvent && eventBannerRef.current && sweepRef.current) {
          const tl = gsap.timeline();
          tl.fromTo(
            sweepRef.current,
            { xPercent: -100, opacity: 0.5 },
            { xPercent: 100, opacity: 0, duration: MOTION.dur.event, ease: 'power2.out' },
            0,
          ).fromTo(
            eventBannerRef.current,
            { scale: 0.78, opacity: 0, y: 5 },
            { scale: 1, opacity: 1, y: 0, duration: 0.26, ease: MOTION.ease.impact },
            0,
          );
        }
      });

      return () => mm.revert();
    },
    { scope: heroRef, dependencies: [lastBall?.seq, lastBallReplayed] },
  );

  useGSAP(
    () => {
      ensureGsapRegistered();
      if (!scorecard) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION.media.anyMotion, () => {
        gsap.fromTo(
          heroRef.current,
          { opacity: 0.9 },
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
        ? 'WICKET!'
        : lastBall.eventCode === '6'
          ? 'SIX!'
          : lastBall.eventCode === '4'
            ? 'FOUR!'
            : null
      : null;

  const sweepColor =
    lastBall?.eventCode === 'W'
      ? 'from-transparent via-red-400/35 to-transparent'
      : lastBall?.eventCode === '6'
        ? 'from-transparent via-amber-300/35 to-transparent'
        : 'from-transparent via-emerald-300/35 to-transparent';

  const battingCode = scorecard?.battingTeam ?? teamA;
  const bowlingCode = scorecard?.bowlingTeam ?? teamB;

  return (
    <section
      ref={heroRef}
      aria-label="Live scoreboard"
      className="is-hero relative overflow-hidden p-5 will-change-transform sm:p-6"
    >
      <div
        ref={sweepRef}
        className={`pointer-events-none absolute inset-0 bg-gradient-to-r opacity-0 ${sweepColor}`}
        aria-hidden="true"
      />

      <div className="relative grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-12 lg:items-center">
        {/* Left: Match Header, Score, Over Strip */}
        <div className="min-w-0 space-y-4 lg:col-span-6">
          <div className="flex flex-col gap-1.5 text-xs sm:flex-row sm:items-center sm:justify-between sm:gap-2">
            <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-start">
              <ConnectionBadge status={wsStatus} onReconnect={onReconnect} onDark />
              <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-blue-200/90 sm:hidden">
                <span>SEQ #{seq}</span>
                {cycle ? <span className="rounded bg-white/10 px-1.5 py-0.5">C{cycle}</span> : null}
              </div>
              <span className="hidden truncate font-semibold text-blue-100 sm:inline">{title}</span>
            </div>
            <p className="truncate font-semibold text-blue-100 sm:hidden">{title}</p>
            <div className="hidden shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-blue-200/90 sm:flex">
              <span>SEQ #{seq}</span>
              {cycle ? <span className="rounded bg-white/10 px-1.5 py-0.5">C{cycle}</span> : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 sm:gap-7" aria-live="polite" aria-atomic="true">
            <div className="flex items-center gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-amber-300/70 bg-blue-500/25 text-xs font-extrabold uppercase text-white shadow-inner">
                {battingCode.slice(0, 3)}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-blue-200">
                    {battingCode}
                  </span>
                  <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-100">
                    {matchStatus.replace('_', ' ')}
                  </span>
                  {bannerLabel ? (
                    <div ref={eventBannerRef}>
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                          lastBall?.eventCode === 'W'
                            ? 'bg-[#DC2626] text-white'
                            : lastBall?.eventCode === '6'
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-emerald-400 text-slate-950'
                        }`}
                      >
                        {bannerLabel}
                      </span>
                    </div>
                  ) : null}
                </div>
                <div className="mt-0.5 flex items-baseline gap-2.5">
                  <span
                    ref={scoreRef}
                    className="inline-block origin-left font-score text-5xl font-extrabold leading-none text-white tabular-nums sm:text-6xl"
                  >
                    {scorecard ? `${scorecard.runs}/${scorecard.wickets}` : '0/0'}
                  </span>
                  <span className="font-mono text-sm font-medium text-blue-200 tabular-nums sm:text-base">
                    ({scorecard?.overs ?? '0.0'} ov)
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-blue-200/80">{venue}</p>
              </div>
            </div>

            <div className="hidden items-center gap-2.5 opacity-85 sm:flex">
              <span className="text-xs font-bold text-blue-300/60">vs</span>
              <div className="flex h-10 w-10 items-center justify-center rounded-full border border-amber-300/40 bg-amber-400/15 text-[11px] font-bold uppercase text-amber-200">
                {bowlingCode.slice(0, 3)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" aria-label="Recent deliveries">
            {overStrip.length === 0 ? (
              <span className="text-xs text-blue-200/80">{emptyStripLabel}</span>
            ) : (
              overStrip.map((ball) => (
                <span
                  key={ball.seq}
                  className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-full border px-1.5 font-mono text-xs font-bold tabular-nums shadow-sm ${deliveryChipTone(ball.eventCode)}`}
                  title={`${ball.overLabel}: ${ball.eventCode}`}
                >
                  {ball.eventCode}
                </span>
              ))
            )}
          </div>
        </div>

        {/* Middle: Telemetry Ledger & Active Players */}
        <div className="min-w-0 space-y-3 lg:col-span-3 lg:border-l lg:border-white/15 lg:pl-5">
          <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-2.5 py-2 text-center">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-200/80">
                CRR
              </div>
              <div className="font-mono text-sm font-bold text-amber-300 tabular-nums">
                {scorecard ? scorecard.runRate.toFixed(2) : '0.00'}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-200/80">
                Extras
              </div>
              <div className="font-mono text-sm font-bold text-white tabular-nums">
                {scorecard?.extras ?? 0}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-200/80">
                {scorecard?.targetRuns ? 'Target' : 'Innings'}
              </div>
              <div className="font-mono text-sm font-bold text-white tabular-nums">
                {scorecard?.targetRuns ?? scorecard?.inningsNumber ?? 1}
              </div>
            </div>
          </div>

          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-blue-200/80">Striker</span>
              <strong className="truncate font-semibold text-white">
                {lastBall?.striker.name ?? '—'}
              </strong>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-blue-200/80">Bowler</span>
              <strong className="truncate font-semibold text-white">
                {lastBall?.bowler.name ?? '—'}
              </strong>
            </div>
          </div>
        </div>

        {/* Right: Lazy 3D Trajectory / SVG Fallback */}
        <div className="h-[132px] w-full min-w-0 overflow-hidden rounded-xl border border-white/15 bg-sapphire-deep/70 lg:col-span-3 lg:h-[150px]">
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
