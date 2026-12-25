import { getEnv } from '../config/env.js';
import { FallbackLLMProvider } from './fallback.provider.js';
import { GeminiLLMProvider } from './gemini.provider.js';
import type { LLMProvider } from './provider.js';

let cachedProvider: LLMProvider | null = null;

export function getLLMProvider(): LLMProvider {
  if (cachedProvider) return cachedProvider;

  const env = getEnv();
  if (env.LLM_PROVIDER === 'gemini' && env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0) {
    cachedProvider = new GeminiLLMProvider({
      apiKey: env.GEMINI_API_KEY.trim(),
      model: env.GEMINI_MODEL,
      timeoutMs: 2500,
    });
  } else {
    cachedProvider = new FallbackLLMProvider();
  }
  return cachedProvider;
}

export function setLLMProviderForTests(provider: LLMProvider | null): void {
  cachedProvider = provider;
}

export type {
  AskIntent,
  AskIntentName,
  CommentaryInput,
  InningsSummaryInput,
  InningsSummaryOutput,
  LLMProvider,
  ModerationInput,
  ModerationResult,
} from './provider.js';
