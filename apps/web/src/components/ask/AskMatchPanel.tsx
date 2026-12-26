'use client';

import { useMutation } from '@tanstack/react-query';
import { Bot, Mic, MicOff, Send, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useAuth } from '@/components/providers/AuthProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useVoiceAsk } from '@/hooks/useVoiceAsk';
import { ApiClientError, krikApi } from '@/lib/api';

const QUICK_PROMPTS = [
  'Who is the top scorer?',
  'Who is the top bowler?',
  'What is the current score?',
  'How many extras?',
  'How many boundaries?',
];

interface AskTurn {
  question: string;
  answer: string;
  refused: boolean;
  sourceSeq?: number;
  viaVoice?: boolean;
}

export function AskMatchPanel({ matchId }: { matchId: string }) {
  const { token } = useAuth();
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<AskTurn[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingVoice, setPendingVoice] = useState(false);

  const askMutation = useMutation({
    mutationFn: (vars: { q: string; viaVoice: boolean }) =>
      krikApi.askMatch(matchId, vars.q, token),
    onSuccess: (res, vars) => {
      setErrorMsg(null);
      setQuestion('');
      setPendingVoice(false);
      setTurns((prev) => [
        {
          question: vars.q,
          answer: res.answer,
          refused: Boolean(res.refused),
          sourceSeq: res.sourceSeq,
          viaVoice: vars.viaVoice,
        },
        ...prev,
      ]);
      if (vars.viaVoice) {
        voice.speak(res.answer);
      }
    },
    onError: (err) => {
      setPendingVoice(false);
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to ask right now.');
    },
  });

  const submitQuestion = useCallback(
    (q: string, viaVoice = false) => {
      const trimmed = q.trim();
      if (trimmed.length < 3) {
        setErrorMsg('Please ask a question of at least 3 characters.');
        return;
      }
      setPendingVoice(viaVoice);
      askMutation.mutate({ q: trimmed, viaVoice });
    },
    [askMutation],
  );

  // Voice reuses the EXACT same grounded POST /api/matches/:id/ask endpoint
  const voice = useVoiceAsk((transcript) => {
    setQuestion(transcript);
    submitQuestion(transcript, true);
  });

  return (
    <Card>
      <CardHeader className="border-b border-slate-100 pb-3.5">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
            Ask the Match
          </CardTitle>
          <div className="flex items-center gap-1.5">
            {voice.speechSynthSupported ? (
              <button
                type="button"
                onClick={() => {
                  if (voice.speakEnabled) voice.stopSpeaking();
                  voice.setSpeakEnabled(!voice.speakEnabled);
                }}
                aria-label={voice.speakEnabled ? 'Mute spoken answers' : 'Enable spoken answers'}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {voice.speakEnabled ? (
                  <Volume2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            ) : null}
            <Badge variant="default" className="text-[10px]">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              DB Grounded
            </Badge>
          </div>
        </div>
        <CardDescription>
          Ask by text or voice — powered strictly by verified match stats.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 pt-4">
        <div className="flex flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => submitQuestion(prompt, false)}
              disabled={askMutation.isPending}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-primary/40 hover:bg-blue-50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              {prompt}
            </button>
          ))}
        </div>

        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submitQuestion(question, false);
          }}
        >
          <Input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={voice.listening ? 'Listening… speak now' : 'e.g. What happened in over 1?'}
            maxLength={300}
            aria-label="Ask a question about the match"
          />
          {voice.supported ? (
            <Button
              type="button"
              size="icon"
              variant={voice.listening ? 'destructive' : 'outline'}
              disabled={askMutation.isPending}
              onClick={() => (voice.listening ? voice.stopListening() : voice.startListening())}
              aria-label={voice.listening ? 'Stop voice input' : 'Ask with voice'}
              aria-pressed={voice.listening}
            >
              {voice.listening ? (
                <MicOff className="h-4 w-4 animate-pulse" aria-hidden="true" />
              ) : (
                <Mic className="h-4 w-4 text-primary" aria-hidden="true" />
              )}
            </Button>
          ) : null}
          <Button type="submit" size="icon" disabled={askMutation.isPending} aria-label="Ask">
            <Send className="h-4 w-4" aria-hidden="true" />
          </Button>
        </form>

        {voice.listening ? (
          <p role="status" className="text-xs font-semibold text-primary">
            Listening for your cricket question…
          </p>
        ) : null}
        {pendingVoice && askMutation.isPending ? (
          <p role="status" className="text-xs text-slate-500">
            Checking stored match data…
          </p>
        ) : null}
        {errorMsg || voice.voiceError ? (
          <p role="alert" className="text-xs font-medium text-red-600">
            {errorMsg ?? voice.voiceError}
          </p>
        ) : null}

        {turns.length > 0 ? (
          <div className="max-h-[260px] space-y-2.5 overflow-y-auto pr-1">
            {turns.map((turn, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs"
              >
                <p className="font-bold text-sapphire">{turn.question}</p>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-700">{turn.answer}</p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Badge variant={turn.refused ? 'warning' : 'default'} className="text-[10px]">
                    {turn.refused ? 'Out of scope (refused)' : 'Verified from DB'}
                  </Badge>
                  {turn.viaVoice ? (
                    <Badge variant="outline" className="text-[10px]">
                      Voice
                    </Badge>
                  ) : null}
                  {voice.speechSynthSupported ? (
                    <button
                      type="button"
                      onClick={() => voice.speak(turn.answer)}
                      className="text-[11px] font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Play audio
                    </button>
                  ) : null}
                  {typeof turn.sourceSeq === 'number' ? (
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      seq #{turn.sourceSeq}
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
