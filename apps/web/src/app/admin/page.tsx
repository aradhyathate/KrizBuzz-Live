'use client';

import type { SimulateOutcome } from '@krikbuzz/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FastForward,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  StepForward,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ErrorState } from '@/components/common/StateViews';
import { useAuth } from '@/components/providers/AuthProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError, krikApi } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';

const FORCED_OUTCOMES: SimulateOutcome[] = [
  'DOT',
  'ONE',
  'TWO',
  'FOUR',
  'SIX',
  'WICKET',
  'WIDE',
  'NO_BALL',
];

export default function AdminPage() {
  const { user, token, hydrated } = useAuth();
  const queryClient = useQueryClient();
  const [matchId] = useState('demo');
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const matchQuery = useQuery({
    queryKey: queryKeys.matches.detail(matchId),
    queryFn: () => krikApi.getMatch(matchId),
    enabled: Boolean(user?.role === 'admin'),
    refetchInterval: 5000,
  });

  const simMutation = useMutation({
    mutationFn: (payload: {
      action: 'step' | 'start' | 'pause' | 'reset' | 'complete_over' | 'complete_innings';
      outcome?: SimulateOutcome;
      intervalMs?: number;
    }) => krikApi.simulate(matchId, token!, payload),
    onSuccess: (res, vars) => {
      setStatusNote(`Action "${vars.action}" succeeded (seq #${String(res.seq ?? '—')}).`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.matches.detail(matchId) });
    },
    onError: (err) => {
      setStatusNote(err instanceof ApiClientError ? err.message : 'Simulation command failed.');
    },
  });

  if (!hydrated) {
    return (
      <div className="container py-10">
        <Skeleton className="h-48 w-full max-w-2xl" />
      </div>
    );
  }

  if (!user || user.role !== 'admin') {
    return (
      <div className="container flex min-h-[60vh] items-center justify-center py-10">
        <Card className="w-full max-w-md border-red-200 text-center">
          <CardHeader>
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-red-50">
              <ShieldAlert className="h-6 w-6 text-red-600" aria-hidden="true" />
            </div>
            <CardTitle>Admin access required</CardTitle>
            <CardDescription>
              The match simulator controls are strictly protected by server-side admin role checks.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center gap-3">
            <Button asChild>
              <Link href="/login">Sign in as Admin</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/matches/demo">Back to Match</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container max-w-3xl space-y-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-primary">
            Admin Only · Role Enforced
          </p>
          <h1 className="mt-0.5 flex items-center gap-2 text-2xl font-extrabold text-sapphire">
            <ShieldCheck className="h-6 w-6 text-primary" aria-hidden="true" />
            Admin Simulator Controls
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Control match <code className="font-mono font-semibold text-sapphire">{matchId}</code>{' '}
            via <code className="font-mono text-xs">POST /api/matches/{matchId}/simulate</code>.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href={`/matches/${matchId}`}>Open Live View</Link>
        </Button>
      </div>

      {matchQuery.isError ? (
        <ErrorState
          message="Could not fetch match state."
          onRetry={() => void matchQuery.refetch()}
        />
      ) : (
        <Card>
          <CardHeader className="border-b border-slate-100 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>{matchQuery.data?.match.title ?? 'Loading…'}</CardTitle>
              <div className="flex gap-2">
                <Badge variant="default" className="uppercase">
                  {matchQuery.data?.match.status ?? '—'}
                </Badge>
                <Badge variant="outline" className="font-mono tabular-nums">
                  seq #{matchQuery.data?.match.currentSeq ?? 0}
                </Badge>
              </div>
            </div>
            <CardDescription className="font-mono tabular-nums">
              {matchQuery.data?.match.scorecard
                ? `${matchQuery.data.match.scorecard.battingTeam} ${matchQuery.data.match.scorecard.runs}/${matchQuery.data.match.scorecard.wickets} (${matchQuery.data.match.scorecard.overs} ov)`
                : 'No active innings data yet.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5 pt-5">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              <Button
                type="button"
                disabled={simMutation.isPending}
                onClick={() => simMutation.mutate({ action: 'step' })}
              >
                <StepForward className="h-4 w-4" aria-hidden="true" />
                Step 1 Ball
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={simMutation.isPending}
                onClick={() => simMutation.mutate({ action: 'start', intervalMs: 2000 })}
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                Start Loop (2s)
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={simMutation.isPending}
                onClick={() => simMutation.mutate({ action: 'pause' })}
              >
                <Pause className="h-4 w-4" aria-hidden="true" />
                Pause Loop
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={simMutation.isPending}
                onClick={() => simMutation.mutate({ action: 'complete_over' })}
              >
                <FastForward className="h-4 w-4" aria-hidden="true" />
                Complete Over
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={simMutation.isPending}
                onClick={() => simMutation.mutate({ action: 'complete_innings' })}
              >
                Complete Innings
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={simMutation.isPending}
                onClick={() => simMutation.mutate({ action: 'reset' })}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                New Cycle
              </Button>
            </div>

            <div className="space-y-2.5 border-t border-slate-100 pt-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Trigger Specific Delivery
              </h2>
              <div className="flex flex-wrap gap-2">
                {FORCED_OUTCOMES.map((outcome) => (
                  <Button
                    key={outcome}
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={simMutation.isPending}
                    onClick={() => simMutation.mutate({ action: 'step', outcome })}
                  >
                    {outcome}
                  </Button>
                ))}
              </div>
            </div>

            {statusNote ? (
              <p
                role="status"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-xs text-slate-700"
              >
                {statusNote}
              </p>
            ) : null}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
