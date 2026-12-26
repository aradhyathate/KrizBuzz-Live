'use client';

import type { ChatMessageDto } from '@krikbuzz/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { useAuth } from '@/components/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError, krikApi } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || 'F';
}

export function ChatPanel({
  matchId,
  liveMessages,
}: {
  matchId: string;
  liveMessages: ChatMessageDto[];
}) {
  const { token, user } = useAuth();
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const historyQuery = useQuery({
    queryKey: queryKeys.matches.chat(matchId),
    queryFn: () => krikApi.getChat(matchId, 60),
  });

  const mergedMessages = useMemo(() => {
    const map = new Map<string, ChatMessageDto>();
    for (const m of historyQuery.data?.messages ?? []) map.set(m.id, m);
    for (const m of liveMessages) map.set(m.id, m);
    return Array.from(map.values()).sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
  }, [historyQuery.data?.messages, liveMessages]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [mergedMessages.length]);

  const sendMutation = useMutation({
    mutationFn: (payload: string) => krikApi.postChat(matchId, token!, payload),
    onSuccess: () => {
      setText('');
      setNotice(null);
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        if (err.status === 422) {
          setNotice(`Blocked by AI moderation: ${err.message}`);
        } else if (err.status === 429) {
          setNotice('Slow down — limit is 5 messages every 10 seconds.');
        } else {
          setNotice(err.message);
        }
      } else {
        setNotice('Could not send message. Please try again.');
      }
    },
  });

  return (
    <Card className="flex h-[440px] flex-col">
      <CardHeader className="border-b border-slate-100 pb-3.5">
        <CardTitle className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-primary" aria-hidden="true" />
            Live Fan Chat
          </span>
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            AI Mod · 5 / 10s
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-3 pt-4">
        <div
          ref={listRef}
          className="flex-1 space-y-2.5 overflow-y-auto pr-1"
          aria-live="polite"
          aria-label="Live fan chat messages"
        >
          {historyQuery.isLoading && mergedMessages.length === 0 ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-3/4" />
              <Skeleton className="h-12 w-2/3" />
            </div>
          ) : historyQuery.isError && mergedMessages.length === 0 ? (
            <ErrorState
              message="Could not load chat messages."
              onRetry={() => void historyQuery.refetch()}
            />
          ) : mergedMessages.length === 0 ? (
            <EmptyState
              title="Quiet in the stands"
              description="Kick off the conversation with your reaction to the latest delivery."
            />
          ) : (
            mergedMessages.map((msg) => (
              <div key={msg.id} className="flex items-start gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 text-[10px] font-bold text-primary">
                  {initialsOf(msg.userName)}
                </span>
                <div className="min-w-0 flex-1 rounded-xl border border-slate-200/70 bg-slate-50 px-3 py-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-xs font-bold text-sapphire">{msg.userName}</span>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="mt-0.5 break-words text-xs leading-relaxed text-slate-700 sm:text-sm">
                    {msg.text}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>

        {notice ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
          >
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        ) : null}

        {user ? (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = text.trim();
              if (!trimmed) return;
              sendMutation.mutate(trimmed);
            }}
          >
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="React to the match…"
              maxLength={500}
              aria-label="Chat message"
            />
            <Button
              type="submit"
              size="icon"
              className="bg-sapphire hover:bg-sapphire-light"
              disabled={sendMutation.isPending || text.trim().length === 0}
              aria-label="Send message"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </Button>
          </form>
        ) : (
          <Button asChild variant="secondary" size="sm" className="w-full">
            <Link href="/login">Sign in to join fan chat</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
