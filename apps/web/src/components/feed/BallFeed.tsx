'use client';

import { useGSAP } from '@gsap/react';
import type { BallDto } from '@krikbuzz/contracts';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Sparkles } from 'lucide-react';
import { useRef } from 'react';
import { EmptyState } from '@/components/common/StateViews';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { LiveSummaryEvent } from '@/hooks/useMatchSocket';
import {
  ensureGsapRegistered,
  MOTION,
  scheduleScrollTriggerRefresh,
} from '@/lib/motion/gsap-registry';

function ballBadgeClass(code: string): string {
  if (code === 'W') return 'bg-[#DC2626] text-white border-[#DC2626]';
  if (code === '6') return 'bg-[#D97706] text-white border-[#D97706]';
  if (code === '4') return 'bg-[#16A34A] text-white border-[#16A34A]';
  if (code.includes('Wd') || code.includes('Nb')) {
    return 'bg-[#0284C7] text-white border-[#0284C7]';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export function BallFeed({
  balls,
  commentaryMap,
  summaries,
}: {
  balls: BallDto[];
  commentaryMap: Record<number, { text: string; source: string }>;
  summaries: LiveSummaryEvent[];
}) {
  const feedRef = useRef<HTMLDivElement | null>(null);
  const topSeq = balls[0]?.seq ?? 0;

  useGSAP(
    () => {
      ensureGsapRegistered();
      const mm = gsap.matchMedia();

      mm.add(MOTION.media.anyMotion, () => {
        const cards = gsap.utils.toArray<HTMLElement>('.kb-ball-card');
        if (cards.length > 0) {
          ScrollTrigger.batch(cards, {
            once: true,
            start: 'top 95%',
            onEnter: (batch) =>
              gsap.fromTo(
                batch,
                { opacity: 0.78, y: 8 },
                {
                  opacity: 1,
                  y: 0,
                  duration: MOTION.dur.ui,
                  stagger: 0.03,
                  ease: MOTION.ease.snap,
                  clearProps: 'transform',
                },
              ),
          });
        }
        const summaryCards = gsap.utils.toArray<HTMLElement>('.kb-summary-card');
        if (summaryCards.length > 0) {
          gsap.fromTo(
            summaryCards,
            { opacity: 0, y: 10 },
            {
              opacity: 1,
              y: 0,
              duration: 0.35,
              stagger: 0.08,
              ease: MOTION.ease.snap,
              clearProps: 'transform',
            },
          );
        }
        scheduleScrollTriggerRefresh(160);
      });

      return () => mm.revert();
    },
    { scope: feedRef, dependencies: [topSeq, summaries.length] },
  );

  return (
    <div ref={feedRef} className="space-y-4">
      {summaries.map((sum) => (
        <article
          key={`${sum.cycle}-${sum.innings}`}
          className="kb-summary-card rounded-2xl border border-amber-200 bg-amber-50/85 p-5 shadow-sm"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-600" aria-hidden="true" />
              <h3 className="text-sm font-bold text-amber-950">
                Innings {sum.innings} Summary — AI Highlights
              </h3>
            </div>
            <span className="rounded-full border border-amber-200 bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-amber-800">
              G2
            </span>
          </div>
          <p className="text-sm leading-relaxed text-amber-950/90">{sum.summaryText}</p>
          <ul className="mt-2.5 space-y-1.5 text-xs text-amber-900/85">
            {sum.highlights.map((item, idx) => (
              <li key={idx} className="flex gap-2">
                <span className="font-mono font-bold text-amber-700">{idx + 1}.</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </article>
      ))}

      <Card>
        <CardHeader className="border-b border-slate-100 pb-3.5">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Ball-by-Ball Commentary</CardTitle>
            <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
              AI Feed
            </span>
          </div>
        </CardHeader>
        <CardContent className="pt-4 md:max-h-[820px] md:overflow-y-auto md:pr-2">
          {balls.length === 0 ? (
            <EmptyState
              title="No deliveries yet"
              description="Live balls and AI commentary will stream here automatically the moment play begins."
            />
          ) : (
            <div className="space-y-2.5">
              {balls.map((ball, index) => {
                const liveComment = commentaryMap[ball.seq];
                const text = liveComment?.text ?? ball.commentary;
                const prevBall = balls[index - 1];
                const isOverDivider = prevBall && prevBall.over !== ball.over;
                const isWicket = ball.eventCode === 'W';

                return (
                  <div key={ball.seq} className="space-y-2.5">
                    {isOverDivider ? (
                      <div className="flex items-center justify-between rounded-lg border border-slate-200/80 bg-slate-50 px-3 py-1.5 font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
                        <span className="text-sapphire">END OF OVER {ball.over}</span>
                        <span>
                          {ball.scoreAfter
                            ? `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} · `
                            : ''}
                          {ball.overLabel}
                        </span>
                      </div>
                    ) : null}

                    <article
                      className={`kb-ball-card flex items-start gap-3 rounded-xl px-2.5 py-2 transition-colors ${
                        isWicket
                          ? 'border border-red-200/90 bg-red-50/75'
                          : 'border border-transparent hover:bg-slate-50/90'
                      }`}
                    >
                      <div className="flex shrink-0 flex-col items-center gap-1">
                        <span
                          className={`inline-flex h-8 w-8 items-center justify-center rounded-full border font-mono text-xs font-bold tabular-nums shadow-sm ${ballBadgeClass(ball.eventCode)}`}
                        >
                          {ball.eventCode}
                        </span>
                        <span className="font-mono text-[10px] font-medium text-slate-400 tabular-nums">
                          {ball.overLabel}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-xs font-bold text-slate-900">
                            {ball.bowler.name}{' '}
                            <span className="font-normal text-slate-400">to</span>{' '}
                            {ball.striker.name}
                          </p>
                          <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                            #{ball.seq}
                          </span>
                        </div>
                        <p className="mt-0.5 min-h-[1.25rem] text-xs leading-relaxed text-slate-600 sm:text-[13px]">
                          {text ?? 'Generating live commentary…'}
                        </p>
                      </div>
                    </article>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
