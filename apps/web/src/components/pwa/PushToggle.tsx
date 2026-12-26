'use client';

import { Bell, BellOff } from 'lucide-react';
import { useAuth } from '@/components/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { usePushNotifications } from '@/hooks/usePush';

export function PushToggle({ matchId }: { matchId: string }) {
  const { token } = useAuth();
  const push = usePushNotifications(matchId, token);

  if (!push.supported) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant={push.subscribed ? 'secondary' : 'outline'}
        size="sm"
        disabled={push.busy}
        onClick={() => void push.toggle()}
        aria-pressed={push.subscribed}
      >
        {push.subscribed ? (
          <>
            <Bell className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Wicket Alerts On
          </>
        ) : (
          <>
            <BellOff className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            Enable Wicket Alerts
          </>
        )}
      </Button>
      {push.error ? (
        <span role="alert" className="text-xs font-medium text-amber-700">
          {push.error}
        </span>
      ) : null}
    </div>
  );
}
