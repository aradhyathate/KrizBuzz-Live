'use client';

import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { ConnectionState } from '@/hooks/useMatchSocket';

export function ConnectionBadge({
  status,
  onReconnect,
  onDark = false,
}: {
  status: ConnectionState;
  onReconnect?: () => void;
  onDark?: boolean;
}) {
  if (status === 'live') {
    return (
      <span
        className={
          onDark
            ? 'inline-flex items-center gap-1.5 rounded-full bg-[#DC2626] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white shadow-sm'
            : 'inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700'
        }
      >
        <span
          className={`kb-live-dot h-1.5 w-1.5 rounded-full ${onDark ? 'bg-white' : 'bg-emerald-500'}`}
          aria-hidden="true"
        />
        Live
      </span>
    );
  }

  if (status === 'replaying' || status === 'connecting' || status === 'reconnecting') {
    const label =
      status === 'replaying'
        ? 'Catching up'
        : status === 'reconnecting'
          ? 'Reconnecting'
          : 'Connecting';
    return (
      <span
        className={
          onDark
            ? 'inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-400/20 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-100'
            : 'inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-800'
        }
      >
        <Wifi className="h-3 w-3 animate-pulse" aria-hidden="true" />
        {label}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onReconnect}
      className="inline-flex items-center gap-1 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      aria-label="Offline — click to reconnect"
    >
      <span
        className={
          onDark
            ? 'inline-flex items-center gap-1 rounded-full border border-red-300/50 bg-red-500/30 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white'
            : 'inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-red-700'
        }
      >
        <WifiOff className="h-3 w-3" aria-hidden="true" />
        Offline
        {onReconnect ? <RefreshCw className="ml-0.5 h-3 w-3" aria-hidden="true" /> : null}
      </span>
    </button>
  );
}
