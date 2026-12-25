'use client';

import type { ScorecardDto } from '@krikbuzz/contracts';
import { useEffect, useState } from 'react';
import {
  type OfflineScorecardRecord,
  readOfflineScorecard,
  saveOfflineScorecard,
} from '@/lib/offline-score-db';

export function useOfflineScore(params: {
  matchId: string;
  title?: string;
  venue?: string;
  scorecard: ScorecardDto | null;
  lastSeq: number;
}) {
  const [isOnline, setIsOnline] = useState(true);
  const [cached, setCached] = useState<OfflineScorecardRecord | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsOnline(navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Load any previously cached snapshot from IndexedDB on mount
  useEffect(() => {
    let active = true;
    readOfflineScorecard(params.matchId)
      .then((rec) => {
        if (active && rec) setCached(rec);
      })
      .catch(() => {
        // IndexedDB unavailable in some restricted private contexts
      });
    return () => {
      active = false;
    };
  }, [params.matchId]);

  // Persist fresh live scorecards to IndexedDB while online
  useEffect(() => {
    if (!params.scorecard || !params.title || !isOnline) return;
    const record: OfflineScorecardRecord = {
      matchId: params.matchId,
      title: params.title,
      venue: params.venue ?? '',
      scorecard: params.scorecard,
      lastSeq: params.lastSeq,
      savedAt: new Date().toISOString(),
    };
    setCached(record);
    void saveOfflineScorecard(record).catch(() => {
      // non-fatal
    });
  }, [params.matchId, params.title, params.venue, params.scorecard, params.lastSeq, isOnline]);

  return {
    isOnline,
    cached,
  };
}
