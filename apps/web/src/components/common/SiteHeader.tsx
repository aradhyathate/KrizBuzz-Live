'use client';

import { LogOut, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/components/providers/AuthProvider';
import { Button } from '@/components/ui/button';

export function SiteHeader() {
  const { user, clearSession } = useAuth();
  const pathname = usePathname();
  const inMatch = pathname.startsWith('/matches');
  const inAdmin = pathname.startsWith('/admin');

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/85 bg-white/95 backdrop-blur-md">
      <div className="container flex h-16 items-center justify-between gap-3">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sapphire shadow-sm">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.3"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" opacity="0.5" />
                <path d="M5 17C9 14 15 10 19 7" />
              </svg>
            </span>
            <span className="flex items-center gap-1.5 text-lg font-extrabold tracking-tight text-sapphire">
              Krikbuzz{' '}
              <span className="rounded bg-[#DC2626] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                Live
              </span>
            </span>
          </Link>

          <nav className="hidden items-center gap-5 sm:flex" aria-label="Main navigation">
            <Link
              href="/matches/demo"
              className={`border-b-2 py-5 text-sm font-semibold transition-colors ${
                inMatch
                  ? 'border-primary text-primary'
                  : 'border-transparent text-slate-500 hover:text-sapphire'
              }`}
            >
              Match Centre
            </Link>
            <Link
              href="/"
              className={`border-b-2 py-5 text-sm font-semibold transition-colors ${
                pathname === '/'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-slate-500 hover:text-sapphire'
              }`}
            >
              Fixtures
            </Link>
            {user?.role === 'admin' ? (
              <Link
                href="/admin"
                className={`inline-flex items-center gap-1.5 border-b-2 py-5 text-sm font-semibold transition-colors ${
                  inAdmin
                    ? 'border-primary text-primary'
                    : 'border-transparent text-slate-500 hover:text-sapphire'
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Admin
              </Link>
            ) : null}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {user?.role === 'admin' ? (
            <Button asChild variant="secondary" size="sm" className="sm:hidden">
              <Link href="/admin" aria-label="Admin">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              </Link>
            </Button>
          ) : null}

          {user ? (
            <div className="flex items-center gap-2.5">
              <span className="hidden max-w-[130px] truncate rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 sm:inline">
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
        </div>
      </div>
    </header>
  );
}
