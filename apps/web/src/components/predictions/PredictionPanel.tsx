'use client';

import { useGSAP } from '@gsap/react';
import type { PredictionBucket } from '@krikbuzz/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import gsap from 'gsap';
import { Lock, Target } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { useAuth } from '@/components/providers/AuthProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError, krikApi } from '@/lib/api';
import { ensureGsapRegistered, MOTION } from '@/lib/motion/gsap-registry';
import { queryKeys } from '@/lib/query-keys';

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5', hint: 'Tight over' },
  { value: '6-10', label: '6–10', hint: 'Balanced' },
  { value: '11+', label: '11+', hint: 'Big over' },
];

export function PredictionPanel({
  matchId,
  currentInnings,
  currentOver,
  oversPerInnings,
  predictionSignal,
}: {
  matchId: string;
  currentInnings: 1 | 2;
  currentOver: number;
  oversPerInnings: number;
  predictionSignal: { innings: 1 | 2; over: number; status: 'LOCKED' | 'SCORED' } | null;
}) {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const nextOpenOver = Math.min(oversPerInnings, currentOver + 1);
  const [selectedOver, setSelectedOver] = useState(nextOpenOver);
  const [bucket, setBucket] = useState<PredictionBucket>('6-10');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useGSAP(
    () => {
      ensureGsapRegistered();
      if (!feedback) return;
      const mm = gsap.matchMedia();
      mm.add(MOTION.media.anyMotion, () => {
        gsap.fromTo(
          '.kb-pred-feedback',
          { opacity: 0, y: 6, scale: 0.98 },
          { opacity: 1, y: 0, scale: 1, duration: MOTION.dur.micro, ease: MOTION.ease.snap },
        );
      });
      return () => mm.revert();
    },
    { scope: cardRef, dependencies: [feedback?.text] },
  );

  useEffect(() => {
    setSelectedOver((prev) => (prev <= currentOver ? nextOpenOver : prev));
  }, [currentOver, nextOpenOver]);

  const myPredictionsQuery = useQuery({
    queryKey: queryKeys.matches.myPredictions(matchId),
    queryFn: () => krikApi.getMyPredictions(matchId, token!),
    enabled: Boolean(token),
  });

  useEffect(() => {
    if (predictionSignal && token) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.matches.myPredictions(matchId) });
    }
  }, [predictionSignal, token, matchId, queryClient]);

  const submitMutation = useMutation({
    mutationFn: () =>
      krikApi.submitPrediction(matchId, token!, {
        innings: currentInnings,
        over: selectedOver,
        bucket,
      }),
    onSuccess: (res) => {
      setFeedback({
        kind: 'ok',
        text: `Locked in "${res.prediction.bucket}" for innings ${res.prediction.innings}, over ${res.prediction.over}.`,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.matches.myPredictions(matchId) });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiClientError ? err.message : 'Unable to submit prediction right now.';
      setFeedback({ kind: 'err', text: msg });
    },
  });

  return (
    <Card ref={cardRef} className="border-border/80 bg-card/90">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Target className="h-4 w-4 text-primary" aria-hidden="true" />
            Predict Next Over
          </CardTitle>
          <Badge variant="outline" className="text-[10px]">
            10 exact · 3 close
          </Badge>
        </div>
        <CardDescription>
          Pick runs for an upcoming over before ball 1. Locked automatically when the over starts.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!user ? (
          <div className="rounded-lg border border-border/80 bg-muted/30 p-4 text-center">
            <Lock className="mx-auto mb-2 h-5 w-5 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground">Sign in to make predictions</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Compete on the live match leaderboard every over.
            </p>
            <Button asChild size="sm" className="mt-3">
              <Link href="/login">Sign in</Link>
            </Button>
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setFeedback(null);
              submitMutation.mutate();
            }}
          >
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-xs">
              <span className="text-muted-foreground">Innings {currentInnings} Target Over</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2"
                  disabled={selectedOver <= nextOpenOver}
                  onClick={() => setSelectedOver((o) => Math.max(nextOpenOver, o - 1))}
                  aria-label="Previous over"
                >
                  -
                </Button>
                <span className="min-w-[52px] text-center font-mono text-sm font-bold text-foreground tabular-nums">
                  Ov {selectedOver}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2"
                  disabled={selectedOver >= oversPerInnings}
                  onClick={() => setSelectedOver((o) => Math.min(oversPerInnings, o + 1))}
                  aria-label="Next over"
                >
                  +
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Runs bucket">
              {BUCKETS.map((opt) => {
                const active = bucket === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setBucket(opt.value)}
                    className={`rounded-lg border px-2 py-3 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      active
                        ? 'border-primary bg-primary/15 text-primary shadow-sm'
                        : 'border-border/70 bg-background/40 text-foreground hover:border-border'
                    }`}
                  >
                    <div className="font-mono text-base font-extrabold tabular-nums">
                      {opt.label}
                    </div>
                    <div className="mt-0.5 text-[10px] text-muted-foreground">{opt.hint}</div>
                  </button>
                );
              })}
            </div>

            {feedback ? (
              <p
                role={feedback.kind === 'err' ? 'alert' : 'status'}
                className={`kb-pred-feedback rounded-md px-3 py-2 text-xs ${
                  feedback.kind === 'err'
                    ? 'border border-destructive/40 bg-destructive/10 text-red-200'
                    : 'border border-primary/40 bg-primary/10 text-primary'
                }`}
              >
                {feedback.text}
              </p>
            ) : null}

            <Button type="submit" className="w-full" disabled={submitMutation.isPending}>
              {submitMutation.isPending ? 'Submitting…' : `Submit for Over ${selectedOver}`}
            </Button>
          </form>
        )}

        {user ? (
          <div className="space-y-2 border-t border-border/60 pt-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Your Predictions
            </h4>
            {myPredictionsQuery.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : myPredictionsQuery.isError ? (
              <ErrorState
                message="Could not load your predictions."
                onRetry={() => void myPredictionsQuery.refetch()}
              />
            ) : (myPredictionsQuery.data?.predictions.length ?? 0) === 0 ? (
              <EmptyState
                title="No predictions yet"
                description="Submit your first over prediction above to earn points."
              />
            ) : (
              <div className="space-y-1.5">
                {myPredictionsQuery.data!.predictions.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-md border border-border/60 bg-background/40 px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-foreground tabular-nums">
                      Inn {p.innings} · Ov {p.over} —{' '}
                      <strong className="font-mono text-primary">{p.bucket}</strong>
                    </span>
                    <Badge
                      variant={
                        p.status === 'SCORED'
                          ? p.points === 10
                            ? 'default'
                            : p.points === 3
                              ? 'warning'
                              : 'outline'
                          : p.status === 'LOCKED'
                            ? 'secondary'
                            : 'outline'
                      }
                      className="text-[10px] tabular-nums"
                    >
                      {p.status === 'SCORED' ? `${p.points ?? 0} pts` : p.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
