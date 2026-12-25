'use client';

import { useMutation } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/components/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
    <div className="container flex min-h-[calc(100vh-3.5rem)] items-center justify-center py-10">
      <Card className="w-full max-w-md border-border/80 bg-card/95 shadow-2xl">
        <CardHeader>
          <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </div>
          <CardTitle className="text-2xl">
            {mode === 'login' ? 'Sign in to Krikbuzz Live' : 'Create your fan account'}
          </CardTitle>
          <CardDescription>
            {mode === 'login'
              ? 'Log in to predict overs, climb the leaderboard, and join fan chat.'
              : 'Public signups receive the fan role automatically.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-border/70 bg-muted/30 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
              }}
              className={`rounded-md py-1.5 text-xs font-semibold transition ${
                mode === 'login' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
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
              className={`rounded-md py-1.5 text-xs font-semibold transition ${
                mode === 'signup' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
              }`}
            >
              Create account
            </button>
          </div>

          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setErrorMsg(null);
              authMutation.mutate();
            }}
          >
            {mode === 'signup' ? (
              <div className="space-y-1.5">
                <label htmlFor="name" className="text-xs font-medium text-muted-foreground">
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
              <label htmlFor="email" className="text-xs font-medium text-muted-foreground">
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
              <label htmlFor="password" className="text-xs font-medium text-muted-foreground">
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
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-200"
              >
                {errorMsg}
              </p>
            ) : null}

            <Button type="submit" className="w-full" disabled={authMutation.isPending}>
              {authMutation.isPending
                ? 'Please wait…'
                : mode === 'login'
                  ? 'Sign in'
                  : 'Create fan account'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
