import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { getLLMProvider, type LLMProvider, type ModerationResult } from '../ai/index.js';
import { getEnv } from '../config/env.js';

const BLOCK_PATTERNS: Array<{
  pattern: RegExp;
  category: ModerationResult['category'];
  reason: string;
}> = [
  {
    pattern: /\b(kill\s+yourself|kys|i\s+will\s+kill\s+you|murder\s+you)\b/i,
    category: 'threat',
    reason: 'Threat or self-harm content is not allowed.',
  },
  {
    pattern: /\b(fuck|motherfucker|bastard|bitch|asshole|cunt|slut|whore)\b/i,
    category: 'profanity',
    reason: 'Abusive profanity is not allowed in match chat.',
  },
  {
    pattern: /\b(nigger|faggot|retard|chink|kike)\b/i,
    category: 'hate_speech',
    reason: 'Hate speech and slurs are not allowed.',
  },
  {
    pattern: /\b(free\s+crypto|claim\s+prize|bit\.ly\/\S+|t\.me\/\S+)\b/i,
    category: 'spam',
    reason: 'Spam and phishing links are not allowed.',
  },
];

function redactExcerpt(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (compact.length <= 4) return '***';
  return `${compact.slice(0, 3)}***${compact.slice(-2)}`;
}

function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function runDeterministicPrefilter(text: string): ModerationResult | null {
  const normalized = text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '');
  for (const rule of BLOCK_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      return {
        allowed: false,
        category: rule.category,
        confidence: 0.99,
        reason: rule.reason,
        provider: 'PREFILTER',
      };
    }
  }
  return null;
}

export function createModerationService(
  prisma: PrismaClient,
  deps?: {
    provider?: LLMProvider;
    failMode?: 'open' | 'closed';
  },
) {
  async function moderateAndAudit(params: {
    matchId: string;
    userId: string;
    text: string;
  }): Promise<ModerationResult> {
    const start = Date.now();
    const provider = deps?.provider ?? getLLMProvider();
    const failMode = deps?.failMode ?? getEnv().MODERATION_FAIL_MODE;

    let result: ModerationResult;

    const prefilterHit = runDeterministicPrefilter(params.text);
    if (prefilterHit) {
      result = prefilterHit;
    } else {
      try {
        result = await provider.moderateChat({ text: params.text });
      } catch {
        // Safe outage handling: deterministic pre-filter already passed.
        if (failMode === 'closed') {
          result = {
            allowed: false,
            category: 'other',
            confidence: 0.5,
            reason: 'Moderation service is temporarily unavailable; please try again.',
            provider: 'FALLBACK',
          };
        } else {
          result = {
            allowed: true,
            category: 'clean',
            confidence: 0.5,
            reason: 'provider_unavailable_fail_open',
            provider: 'FALLBACK',
          };
        }
      }
    }

    const latencyMs = Date.now() - start;

    await prisma.moderationLog.create({
      data: {
        matchId: params.matchId,
        userId: params.userId,
        textHash: hashText(params.text),
        excerptRedacted: redactExcerpt(params.text),
        verdict: result.allowed ? 'ALLOW' : 'BLOCK',
        reason: result.reason,
        provider: result.provider,
        latencyMs,
      },
    });

    return result;
  }

  return {
    moderateAndAudit,
  };
}
