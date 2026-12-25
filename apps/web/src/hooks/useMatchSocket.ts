'use client';

import type {
  BallDto,
  ChatMessageDto,
  LeaderboardEntryDto,
  ScorecardDto,
} from '@krikbuzz/contracts';
import { useEffect, useRef, useState } from 'react';
import { getWsBaseUrl } from '@/lib/api';

export type ConnectionState = 'connecting' | 'replaying' | 'live' | 'reconnecting' | 'offline';

export interface LiveSummaryEvent {
  cycle: number;
  innings: 1 | 2;
  summaryText: string;
  highlights: [string, string, string];
}

export interface UseMatchSocketResult {
  status: ConnectionState;
  lastSeq: number;
  lastBall: BallDto | null;
  lastBallReplayed: boolean;
  scorecard: ScorecardDto | null;
  cycle: number | null;
  replayedCount: number;
  balls: BallDto[];
  commentaryMap: Record<number, { text: string; source: string }>;
  liveChat: ChatMessageDto[];
  liveLeaderboard: LeaderboardEntryDto[] | null;
  liveSummaries: LiveSummaryEvent[];
  lastPredictionSignal: { innings: 1 | 2; over: number; status: 'LOCKED' | 'SCORED' } | null;
  reconnectNow: () => void;
}

interface IncomingWsFrame {
  type: string;
  seq?: number;
  cycle?: number;
  newCycle?: number;
  replayed?: boolean;
  ball?: BallDto;
  scorecard?: ScorecardDto;
  commentary?: string;
  source?: string;
  message?: ChatMessageDto;
  leaderboard?: LeaderboardEntryDto[];
  latestSeq?: number;
  count?: number;
  innings?: 1 | 2;
  over?: number;
  status?: 'LOCKED' | 'SCORED';
  summaryText?: string;
  highlights?: [string, string, string];
}

export function useMatchSocket(
  matchId: string,
  initialBalls: BallDto[],
  initialSeq: number,
  initialScorecard: ScorecardDto | null,
): UseMatchSocketResult {
  const [status, setStatus] = useState<ConnectionState>('connecting');
  const [lastSeq, setLastSeq] = useState<number>(initialSeq);
  const [balls, setBalls] = useState<BallDto[]>(initialBalls);
  const [lastBall, setLastBall] = useState<BallDto | null>(initialBalls[0] ?? null);
  const [lastBallReplayed, setLastBallReplayed] = useState(false);
  const [scorecard, setScorecard] = useState<ScorecardDto | null>(initialScorecard);
  const [cycle, setCycle] = useState<number | null>(null);
  const [replayedCount, setReplayedCount] = useState(0);
  const [commentaryMap, setCommentaryMap] = useState<
    Record<number, { text: string; source: string }>
  >({});
  const [liveChat, setLiveChat] = useState<ChatMessageDto[]>([]);
  const [liveLeaderboard, setLiveLeaderboard] = useState<LeaderboardEntryDto[] | null>(null);
  const [liveSummaries, setLiveSummaries] = useState<LiveSummaryEvent[]>([]);
  const [lastPredictionSignal, setLastPredictionSignal] = useState<{
    innings: 1 | 2;
    over: number;
    status: 'LOCKED' | 'SCORED';
  } | null>(null);
  const [reconnectTick, setReconnectTick] = useState(0);

  const seenSeqsRef = useRef<Set<number>>(new Set(initialBalls.map((b) => b.seq)));
  const lastSeqRef = useRef<number>(initialSeq);
  const seenChatRef = useRef<Set<string>>(new Set());

  // Seed initial hydrated HTTP data monotonically (never regress newer WS state)
  useEffect(() => {
    if (initialSeq > lastSeqRef.current) {
      lastSeqRef.current = initialSeq;
      setLastSeq(initialSeq);
    }
    if (initialScorecard) {
      setScorecard((prev) => prev ?? initialScorecard);
    }
    if (initialBalls.length > 0) {
      setBalls((prev) => {
        const merged = new Map<number, BallDto>();
        for (const b of prev) merged.set(b.seq, b);
        for (const b of initialBalls) {
          seenSeqsRef.current.add(b.seq);
          if (!merged.has(b.seq)) merged.set(b.seq, b);
        }
        return Array.from(merged.values())
          .sort((a, b) => b.seq - a.seq)
          .slice(0, 120);
      });
    }
  }, [initialBalls, initialSeq, initialScorecard]);

  useEffect(() => {
    let closedByEffect = false;
    let attempt = 0;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let pingTimer: number | null = null;

    const connect = () => {
      if (closedByEffect) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
        retryTimer = window.setTimeout(connect, 2500);
        return;
      }

      const since = lastSeqRef.current;
      const wsUrl = `${getWsBaseUrl()}?matchId=${encodeURIComponent(matchId)}&since=${since}`;
      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        attempt = 0;
        setStatus('replaying');
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20_000);
      };

      ws.onmessage = (event) => {
        let frame: IncomingWsFrame;
        try {
          frame = JSON.parse(String(event.data)) as IncomingWsFrame;
        } catch {
          return;
        }

        switch (frame.type) {
          case 'connected':
            if (typeof frame.cycle === 'number') setCycle(frame.cycle);
            break;

          case 'ball': {
            if (typeof frame.seq !== 'number' || !frame.ball) return;
            const incomingSeq = frame.seq;
            if (seenSeqsRef.current.has(incomingSeq)) return;
            seenSeqsRef.current.add(incomingSeq);

            if (incomingSeq > lastSeqRef.current) {
              lastSeqRef.current = incomingSeq;
              setLastSeq(incomingSeq);
            }

            if (typeof frame.cycle === 'number') setCycle(frame.cycle);
            if (frame.scorecard) setScorecard(frame.scorecard);
            setLastBall(frame.ball);
            setLastBallReplayed(Boolean(frame.replayed));
            if (frame.replayed) {
              setReplayedCount((c) => c + 1);
            }

            const newBall = frame.ball;
            setBalls((prev) => {
              const next = [newBall, ...prev.filter((b) => b.seq !== newBall.seq)];
              next.sort((a, b) => b.seq - a.seq);
              return next.slice(0, 120);
            });
            break;
          }

          case 'replay_complete':
            setStatus('live');
            break;

          case 'commentary':
            if (typeof frame.seq === 'number' && typeof frame.commentary === 'string') {
              const seq = frame.seq;
              const text = frame.commentary;
              const source = frame.source ?? 'FALLBACK';
              setCommentaryMap((prev) => ({ ...prev, [seq]: { text, source } }));
            }
            break;

          case 'chat':
            if (frame.message && !seenChatRef.current.has(frame.message.id)) {
              seenChatRef.current.add(frame.message.id);
              const msg = frame.message;
              setLiveChat((prev) => [...prev, msg].slice(-120));
            }
            break;

          case 'leaderboard':
            if (Array.isArray(frame.leaderboard)) {
              setLiveLeaderboard(frame.leaderboard);
            }
            break;

          case 'prediction_update':
            if (frame.innings && frame.over && frame.status) {
              setLastPredictionSignal({
                innings: frame.innings,
                over: frame.over,
                status: frame.status,
              });
            }
            break;

          case 'innings_summary':
            if (frame.innings && frame.summaryText && Array.isArray(frame.highlights)) {
              const sumItem: LiveSummaryEvent = {
                cycle: frame.cycle ?? 1,
                innings: frame.innings,
                summaryText: frame.summaryText,
                highlights: frame.highlights,
              };
              setLiveSummaries((prev) => {
                const exists = prev.some(
                  (s) => s.cycle === sumItem.cycle && s.innings === sumItem.innings,
                );
                return exists ? prev : [sumItem, ...prev];
              });
            }
            break;

          case 'match_reset':
            if (typeof frame.newCycle === 'number') setCycle(frame.newCycle);
            if (frame.scorecard) setScorecard(frame.scorecard);
            setBalls([]);
            setLiveSummaries([]);
            break;

          default:
            break;
        }
      };

      ws.onclose = () => {
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (closedByEffect) return;
        setStatus(
          typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting',
        );
        attempt += 1;
        const baseDelay = Math.min(8000, 500 * Math.pow(2, attempt));
        const jitter = Math.random() * 350;
        retryTimer = window.setTimeout(connect, baseDelay + jitter);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const handleOnline = () => {
      if (retryTimer) window.clearTimeout(retryTimer);
      connect();
    };
    const handleOffline = () => setStatus('offline');

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    connect();

    return () => {
      closedByEffect = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (retryTimer) window.clearTimeout(retryTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      ws?.close(1000);
    };
  }, [matchId, reconnectTick]);

  return {
    status,
    lastSeq,
    lastBall,
    lastBallReplayed,
    scorecard,
    cycle,
    replayedCount,
    balls,
    commentaryMap,
    liveChat,
    liveLeaderboard,
    liveSummaries,
    lastPredictionSignal,
    reconnectNow: () => setReconnectTick((t) => t + 1),
  };
}
