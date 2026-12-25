'use client';

import { useGSAP } from '@gsap/react';
import type { BallDto } from '@krikbuzz/contracts';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Sparkles } from 'lucide-react';
import { useRef } from 'react';
import { EmptyState } from '@/components/common/StateViews';
import { Badge } from '@/components/ui/badge';
import type { LiveSummaryEvent } from '@/hooks/useMatchSocket';
import {
  ensureGsapRegistered,
  MOTION,
  scheduleScrollTriggerRefresh,
} from '@/lib/motion/gsap-registry';

function ballBadgeClass(code: string): string {
  if (code === 'W') return 'bg-red-500/20 text-red-200 border-red-500/40';
  if (code === '6') return 'bg-amber-400/20 text-amber-200 border-amber-400/40';
  if (code === '4') return 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40';
  if (code.includes('Wd') || code.includes('Nb')) {
    return 'bg-sky-500/15 text-sky-200 border-sky-400/40';
  }
  return 'bg-secondary text-foreground border-border';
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
                { opacity: 0.72, y: 10 },
                {
                  opacity: 1,
                  y: 0,
                  duration: MOTION.dur.ui,
                  stagger: 0.04,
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
            { opacity: 0, y: 12 },
            {
              opacity: 1,
              y: 0,
              duration: 0.4,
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
    <div ref={feedRef} className="space-y-3">
      {summaries.map((sum) => (
        <article
          key={`${sum.cycle}-${sum.innings}`}
          className="kb-summary-card rounded-xl border border-amber-400/35 bg-amber-500/10 p-4"
        >
          <div className="mb-2 flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-300" aria-hidden="true" />
            <h3 className="text-sm font-bold text-amber-200">
              Innings {sum.innings} Summary — AI Highlights
            </h3>
          </div>
          <p className="text-sm text-foreground/95">{sum.summaryText}</p>
          <ul className="mt-2.5 space-y-1.5 text-xs text-muted-foreground">
            {sum.highlights.map((item, idx) => (
              <li key={idx} className="flex gap-2">
                <span className="font-mono font-bold text-amber-300">{idx + 1}.</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </article>
      ))}

      {balls.length === 0 ? (
        <EmptyState
          title="No deliveries yet"
          description="Live balls and AI commentary will stream here automatically the moment play begins."
        />
      ) : (
        <div className="space-y-2">
          {balls.map((ball) => {
            const liveComment = commentaryMap[ball.seq];
            const text = liveComment?.text ?? ball.commentary;
            return (
              <article
                key={ball.seq}
                className="kb-ball-card flex items-start gap-3 rounded-xl border border-border/70 bg-card/85 p-3 transition-colors hover:border-border"
              >
                <div className="flex shrink-0 flex-col items-center gap-1">
                  <span
                    className={`inline-flex h-9 min-w-[38px] items-center justify-center rounded-lg border px-2 font-mono text-sm font-extrabold tabular-nums ${ballBadgeClass(ball.eventCode)}`}
                  >
                    {ball.eventCode}
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                    {ball.overLabel}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <p className="text-xs font-semibold text-foreground">
                      {ball.bowler.name} <span className="text-muted-foreground">to</span>{' '}
                      {ball.striker.name}
                    </p>
                    <Badge variant="outline" className="font-mono text-[10px] tabular-nums">
                      #{ball.seq}
                    </Badge>
                  </div>
                  <p className="mt-1 min-h-[1.25rem] text-sm leading-snug text-muted-foreground transition-opacity duration-300">
                    {text ?? 'Generating live commentary…'}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
