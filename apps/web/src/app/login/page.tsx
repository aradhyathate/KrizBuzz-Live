'use client';

import { useMutation } from '@tanstack/react-query';
import { Lock, ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/components/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiClientError, krikApi } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const { setSession } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const authMutation = useMutation({
    mutationFn: () =>
      mode === 'login'
        ? krikApi.login({ email, password })
        : krikApi.signup({ email, password, name }),
    onSuccess: (res) => {
      setSession(res.token, res.user);
      router.push(res.user.role === 'admin' ? '/admin' : '/matches/demo');
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Authentication failed.');
    },
  });

  return (
    <div className="container flex min-h-[calc(100vh-4rem)] items-center justify-center py-8 sm:py-12">
      <div className="is-card grid w-full max-w-4xl overflow-hidden md:grid-cols-12">
        {/* Left Royal Sapphire panel */}
        <div className="is-hero flex flex-col justify-between gap-8 rounded-none p-7 sm:p-9 md:col-span-5">
          <div className="space-y-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-blue-100">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Match-Night Access
            </span>
            <h1 className="font-score text-4xl font-extrabold uppercase leading-none text-white sm:text-5xl">
              Predict overs. Climb the board.
            </h1>
            <p className="text-xs leading-relaxed text-blue-100/85 sm:text-sm">
              Sign in to lock next-over predictions, appear on the live leaderboard, and join the
              AI-moderated fan room.
            </p>
          </div>

          <div className="rounded-xl border border-white/15 bg-white/10 p-4 text-xs text-blue-100">
            <div className="flex items-center gap-1.5 font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-300" aria-hidden="true" />
              Server-enforced security
            </div>
            <p className="mt-1 leading-relaxed text-blue-100/80">
              Argon2id password hashing, Bearer JWT auth, and public signup strictly limited to the{' '}
              <strong className="text-white">fan</strong> role.
            </p>
          </div>
        </div>

        {/* Right Daylight Auth Form */}
        <div className="space-y-5 bg-white p-7 sm:p-9 md:col-span-7">
          <div>
            <h2 className="text-2xl font-extrabold tracking-tight text-sapphire">
              {mode === 'login' ? 'Sign in to Krikbuzz Live' : 'Create your fan account'}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {mode === 'login'
                ? 'Welcome back — jump straight into the live match centre.'
                : 'Takes under 15 seconds. Instant access to predictions & chat.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
              }}
              className={`rounded-lg py-2 text-xs font-bold transition ${
                mode === 'login'
                  ? 'bg-white text-sapphire shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setErrorMsg(null);
              }}
              className={`rounded-lg py-2 text-xs font-bold transition ${
                mode === 'signup'
                  ? 'bg-white text-sapphire shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Create account
            </button>
          </div>

          <form
            className="space-y-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              setErrorMsg(null);
              authMutation.mutate();
            }}
          >
            {mode === 'signup' ? (
              <div className="space-y-1.5">
                <label htmlFor="name" className="text-xs font-semibold text-slate-700">
                  Display name
                </label>
                <Input
                  id="name"
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                />
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="email" className="text-xs font-semibold text-slate-700">
                Email
              </label>
              <Input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="fan@example.com"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="password" className="text-xs font-semibold text-slate-700">
                Password
              </label>
              <Input
                id="password"
                type="password"
                required
                minLength={mode === 'signup' ? 8 : 1}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
            </div>

            {errorMsg ? (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
              >
                {errorMsg}
              </p>
            ) : null}

            <Button type="submit" size="lg" className="w-full" disabled={authMutation.isPending}>
              {authMutation.isPending
                ? 'Please wait…'
                : mode === 'login'
                  ? 'Sign in'
                  : 'Create fan account'}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
