'use client';

import { LogOut, Radio, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useAuth } from '@/components/providers/AuthProvider';
import { Button } from '@/components/ui/button';

export function SiteHeader() {
  const { user, clearSession } = useAuth();

  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur-md">
      <div className="container flex h-14 items-center justify-between gap-3">
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
            <Radio className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-base font-extrabold tracking-tight text-foreground">
            Krikbuzz <span className="text-primary">Live</span>
          </span>
        </Link>

        <nav className="flex items-center gap-2" aria-label="Main navigation">
          <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
            <Link href="/matches/demo">Match Centre</Link>
          </Button>
          {user?.role === 'admin' ? (
            <Button asChild variant="secondary" size="sm">
              <Link href="/admin">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span className="hidden sm:inline">Admin</span>
              </Link>
            </Button>
          ) : null}
          {user ? (
            <div className="flex items-center gap-2">
              <span className="hidden max-w-[120px] truncate text-xs font-medium text-muted-foreground sm:inline">
                {user.name}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={clearSession}
                aria-label="Log out"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Log out</span>
              </Button>
            </div>
          ) : (
            <Button asChild size="sm">
              <Link href="/login">Sign in</Link>
            </Button>
          )}
        </nav>
      </div>
    </header>
  );
}
