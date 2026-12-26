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
  { value: '0-5', label: '0–5', hint: 'Tight' },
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
          { opacity: 0, y: 5, scale: 0.98 },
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
        text: `Locked "${res.prediction.bucket}" for inn ${res.prediction.innings}, over ${res.prediction.over}.`,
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
    <Card ref={cardRef}>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 whitespace-nowrap">
            <Target className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            Predict Over
          </CardTitle>
          <Badge variant="outline" className="shrink-0 whitespace-nowrap font-mono text-[10px]">
            10 / 3 pts
          </Badge>
        </div>
        <CardDescription>
          Pick runs before ball 1. Locked automatically when the over starts.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!user ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
            <Lock className="mx-auto mb-2 h-5 w-5 text-slate-400" aria-hidden="true" />
            <p className="text-sm font-bold text-sapphire">Sign in to make predictions</p>
            <p className="mt-1 text-xs text-slate-500">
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
            <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="font-medium text-slate-500">Inn {currentInnings} Over</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 w-7 rounded-lg p-0"
                  disabled={selectedOver <= nextOpenOver}
                  onClick={() => setSelectedOver((o) => Math.max(nextOpenOver, o - 1))}
                  aria-label="Previous over"
                >
                  -
                </Button>
                <span className="min-w-[46px] text-center font-mono text-sm font-bold text-sapphire tabular-nums">
                  Ov {selectedOver}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 w-7 rounded-lg p-0"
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
                    className={`rounded-xl border px-2 py-3 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      active
                        ? 'border-primary bg-primary text-white shadow-sm'
                        : 'border-slate-200 bg-white text-sapphire hover:border-primary/40 hover:bg-blue-50/40'
                    }`}
                  >
                    <div className="font-mono text-sm font-extrabold tabular-nums">
                      {opt.label}
                    </div>
                    <div
                      className={`mt-0.5 text-[10px] font-medium ${active ? 'text-blue-100' : 'text-slate-400'}`}
                    >
                      {opt.hint}
                    </div>
                  </button>
                );
              })}
            </div>

            {feedback ? (
              <p
                role={feedback.kind === 'err' ? 'alert' : 'status'}
                className={`kb-pred-feedback rounded-xl border px-3 py-2 text-xs font-medium ${
                  feedback.kind === 'err'
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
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
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Your Predictions
            </h4>
            {myPredictionsQuery.isLoading ? (
              <Skeleton className="h-14 w-full" />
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
                    className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-slate-700 tabular-nums">
                      Inn {p.innings} · Ov {p.over} —{' '}
                      <strong className="font-mono text-sapphire">{p.bucket}</strong>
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
