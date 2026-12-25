'use client';

import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { ConnectionState } from '@/hooks/useMatchSocket';

export function ConnectionBadge({
  status,
  onReconnect,
}: {
  status: ConnectionState;
  onReconnect?: () => void;
}) {
  if (status === 'live') {
    return (
      <Badge variant="default" className="uppercase tracking-wider">
        <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
        Live
      </Badge>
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
      <Badge variant="warning" className="uppercase tracking-wider">
        <Wifi className="h-3 w-3 animate-pulse" aria-hidden="true" />
        {label}
      </Badge>
    );
  }

  return (
    <button
      type="button"
      onClick={onReconnect}
      className="inline-flex items-center gap-1 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label="Offline — click to reconnect"
    >
      <Badge variant="danger" className="uppercase tracking-wider">
        <WifiOff className="h-3 w-3" aria-hidden="true" />
        Offline
        {onReconnect ? <RefreshCw className="ml-0.5 h-3 w-3" aria-hidden="true" /> : null}
      </Badge>
    </button>
  );
}
