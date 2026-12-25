'use client';

import { useCallback, useEffect, useState } from 'react';
import { getApiBaseUrl } from '@/lib/api';

function base64UrlToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    view[i] = raw.charCodeAt(i);
  }
  return view;
}

export function usePushNotifications(matchId: string, token: string | null) {
  const [supported, setSupported] = useState(false);
  const [serverEnabled, setServerEnabled] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isSupported =
      'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    setSupported(isSupported);
    if (!isSupported) return;

    fetch(`${getApiBaseUrl()}/api/push/vapid-public-key`)
      .then((r) => r.json())
      .then((data: { enabled?: boolean; publicKey?: string | null }) => {
        setServerEnabled(Boolean(data.enabled));
        setPublicKey(data.publicKey ?? null);
      })
      .catch(() => {
        setServerEnabled(false);
      });

    navigator.serviceWorker
      .getRegistration()
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => setSubscribed(Boolean(sub)))
      .catch(() => {
        // ignore
      });
  }, []);

  const toggle = useCallback(async () => {
    setError(null);
    if (!token) {
      setError('Sign in to enable wicket push alerts.');
      return;
    }
    if (!supported || !serverEnabled || !publicKey) {
      setError('Push notifications are not configured on this server yet (missing VAPID keys).');
      return;
    }

    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      const existing = await reg.pushManager.getSubscription();

      if (existing) {
        await fetch(`${getApiBaseUrl()}/api/push/subscribe`, {
          method: 'DELETE',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ endpoint: existing.endpoint }),
        });
        await existing.unsubscribe();
        setSubscribed(false);
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setError('Notification permission denied in browser.');
        return;
      }

      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToUint8Array(publicKey),
      });

      const res = await fetch(`${getApiBaseUrl()}/api/push/subscribe`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...subscription.toJSON(),
          matchId,
        }),
      });
      if (!res.ok) {
        throw new Error('Could not persist push subscription.');
      }
      setSubscribed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update push alerts.');
    } finally {
      setBusy(false);
    }
  }, [token, supported, serverEnabled, publicKey, matchId]);

  return {
    supported,
    serverEnabled,
    subscribed,
    busy,
    error,
    toggle,
  };
}
