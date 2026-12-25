'use client';

import { WifiOff } from 'lucide-react';
import type { OfflineScorecardRecord } from '@/lib/offline-score-db';

/**
 * Displays the last cached IndexedDB scorecard while offline.
 * Explicitly labels cached data as OFFLINE (never presents cached scores as live).
 */
export function OfflineScoreBanner({ cached }: { cached: OfflineScorecardRecord | null }) {
  return (
    <div
      role="status"
      className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 font-bold uppercase tracking-wider text-amber-300">
          <WifiOff className="h-4 w-4" aria-hidden="true" />
          Offline — Cached Scorecard (Not Live)
        </span>
        {cached ? (
          <span className="font-mono text-[11px] text-amber-200/90 tabular-nums">
            Last updated: {new Date(cached.savedAt).toLocaleString()}
          </span>
        ) : null}
      </div>
      {cached ? (
        <p className="mt-1.5 text-sm font-semibold text-foreground tabular-nums">
          {cached.title}: {cached.scorecard.battingTeam} {cached.scorecard.runs}/
          {cached.scorecard.wickets} ({cached.scorecard.overs} ov, seq #{cached.lastSeq})
        </p>
      ) : (
        <p className="mt-1 text-amber-200/80">
          No cached scorecard stored yet. Reconnect to sync live updates.
        </p>
      )}
    </div>
  );
}
