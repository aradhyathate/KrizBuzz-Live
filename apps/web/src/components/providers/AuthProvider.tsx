'use client';

import type { UserDto } from '@krikbuzz/contracts';
import { createContext, createElement, useCallback, useContext, useEffect, useState } from 'react';
import { krikApi } from '@/lib/api';

const TOKEN_STORAGE_KEY = 'kb_auth_token';

interface AuthContextValue {
  token: string | null;
  user: UserDto | null;
  hydrated: boolean;
  setSession: (token: string, user: UserDto) => void;
  clearSession: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserDto | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const clearSession = useCallback(() => {
    setToken(null);
    setUser(null);
    try {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const setSession = useCallback((nextToken: string, nextUser: UserDto) => {
    setToken(nextToken);
    setUser(nextUser);
    try {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    let active = true;
    const saved = (() => {
      try {
        return window.localStorage.getItem(TOKEN_STORAGE_KEY);
      } catch {
        return null;
      }
    })();

    if (!saved) {
      setHydrated(true);
      return;
    }

    krikApi
      .me(saved)
      .then((res) => {
        if (!active) return;
        setToken(saved);
        setUser(res.user);
      })
      .catch(() => {
        if (!active) return;
        clearSession();
      })
      .finally(() => {
        if (active) setHydrated(true);
      });

    return () => {
      active = false;
    };
  }, [clearSession]);

  return createElement(
    AuthContext.Provider,
    { value: { token, user, hydrated, setSession, clearSession } },
    children,
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
