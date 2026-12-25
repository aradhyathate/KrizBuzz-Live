import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { sanitizeOneLineCommentary, verifyTextNumbersAgainstFacts } from '../src/ai/guardrails.js';
import { setLLMProviderForTests, type LLMProvider } from '../src/ai/index.js';
import { buildApp } from '../src/app.js';
import { signAccessToken } from '../src/lib/jwt.js';
import {
  buildCommentaryInputFromBall,
  processCommentaryJob,
  processInningsSummaryJob,
} from '../src/services/ai-jobs.service.js';
import { createAskService } from '../src/services/ask.service.js';
import { createScoringEngineService } from '../src/services/scoring-engine.service.js';
import { attachWsHub, type WsHubHandle } from '../src/ws/hub.js';

const prisma = new PrismaClient();
const scoring = createScoringEngineService(prisma);
const runId = Date.now();
const MATCH_ID = `test-ai-${runId}`;

describe('Phase 8 AI guardrails (unit)', () => {
  it('catches hallucinated numbers outside the fact pack', () => {
    const facts = { runs: 54, wickets: 1, overs: '6.4', batter: 'R. Sharma' };
    expect(verifyTextNumbersAgainstFacts('India are 54/1 after 6.4 overs.', facts).valid).toBe(
      true,
    );
    const bad = verifyTextNumbersAgainstFacts('R. Sharma smashed 99 runs off 40 balls!', facts);
    expect(bad.valid).toBe(false);
    expect(bad.ungroundedNumbers).toEqual(['99', '40']);
  });

  it('sanitizes commentary to a clean single line <= 180 chars', () => {
    const raw = '  **"What a shot!\nHuge six\tinto the stands!"**  ' + 'x'.repeat(200);
    const clean = sanitizeOneLineCommentary(raw);
    expect(clean.includes('\n')).toBe(false);
    expect(clean.includes('**')).toBe(false);
    expect(clean.length).toBeLessThanOrEqual(180);
  });
});

describe('Phase 8 Commentary, Ask the Match, Innings Summary & Guardrails (integration)', () => {
  let app: FastifyInstance;
  let hub: WsHubHandle;
  let sub: Redis;
  let wsUrl = '';
  let adminToken = '';

  beforeAll(async () => {
    sub = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
    app = await buildApp();
    hub = attachWsHub(app, { prisma, subscriber: sub });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    wsUrl = `ws://127.0.0.1:${port}/ws`;

    adminToken = await signAccessToken({
      sub: 'ai-admin',
      email: 'a@t.local',
      name: 'Admin',
      role: 'admin',
    });

    await prisma.match.create({
      data: {
        id: MATCH_ID,
        title: 'AI Grounding Test Match',
        teamA: 'India',
        teamB: 'Australia',
        shortA: 'IND',
        shortB: 'AUS',
        venue: 'Test Arena',
        oversPerInnings: 1,
        status: 'LIVE',
        isDemo: false,
        currentCycle: 1,
        currentSeq: 0,
        currentInnings: 1,
        currentOver: 1,
        currentLegalBall: 0,
        battingTeam: 'IND',
        bowlingTeam: 'AUS',
      },
    });

    await prisma.player.createMany({
      data: [
        {
          id: `${MATCH_ID}-i1`,
          matchId: MATCH_ID,
          name: 'Rohit Sharma',
          shortName: 'R. Sharma',
          team: 'IND',
          role: 'BATTER',
          battingOrder: 1,
        },
        {
          id: `${MATCH_ID}-i2`,
          matchId: MATCH_ID,
          name: 'Virat Kohli',
          shortName: 'V. Kohli',
          team: 'IND',
          role: 'BATTER',
          battingOrder: 2,
        },
        {
          id: `${MATCH_ID}-a1`,
          matchId: MATCH_ID,
          name: 'Pat Cummins',
          shortName: 'P. Cummins',
          team: 'AUS',
          role: 'BOWLER',
          battingOrder: 1,
        },
        {
          id: `${MATCH_ID}-a2`,
          matchId: MATCH_ID,
          name: 'Mitchell Starc',
          shortName: 'M. Starc',
          team: 'AUS',
          role: 'BOWLER',
          battingOrder: 2,
        },
      ],
    });

    await prisma.match.update({
      where: { id: MATCH_ID },
      data: {
        strikerId: `${MATCH_ID}-i1`,
        nonStrikerId: `${MATCH_ID}-i2`,
        currentBowlerId: `${MATCH_ID}-a1`,
      },
    });

    await prisma.innings.create({
      data: {
        matchId: MATCH_ID,
        cycle: 1,
        inningsNumber: 1,
        battingTeam: 'IND',
        bowlingTeam: 'AUS',
        status: 'IN_PROGRESS',
      },
    });
  });

  afterEach(() => {
    setLLMProviderForTests(null);
  });

  afterAll(async () => {
    await hub.close();
    await app.close();
    await sub.quit();
    await prisma.match.deleteMany({ where: { id: MATCH_ID } });
    await prisma.$disconnect();
  });

  it('generates grounded async commentary, rejects hallucinated stats, and publishes WS event', async () => {
    const ws = new WebSocket(`${wsUrl}?matchId=${MATCH_ID}`);
    const events: Array<{ type: string; seq?: number; commentary?: string; source?: string }> = [];
    ws.on('message', (d) => events.push(JSON.parse(String(d))));
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    await new Promise((r) => setTimeout(r, 100));

    // Commit a FOUR (seq 1)
    const d1 = await scoring.playNextDelivery(MATCH_ID, { outcome: 'FOUR' });

    // Malicious mock provider tries to invent "999 runs" -> guardrail MUST fall back to deterministic line!
    const hallucinatingProvider: LLMProvider = {
      name: 'GEMINI',
      model: 'mock-hallucinator',
      async moderateChat() {
        return {
          allowed: true,
          category: 'clean',
          confidence: 1,
          reason: null,
          provider: 'GEMINI',
        };
      },
      async generateCommentary() {
        return 'R. Sharma smashes his 999th career run into orbit!';
      },
      async interpretQuestion() {
        return { intent: 'OUT_OF_SCOPE' };
      },
      async generateInningsSummary() {
        return {
          summaryText: 'India reached 999/0 in 20 overs.',
          highlights: ['Fake 100', 'Fake 200', 'Fake 300'],
        };
      },
    };

    const res = await processCommentaryJob(
      prisma,
      {
        matchId: MATCH_ID,
        cycle: d1.cycle,
        seq: d1.seq,
        input: buildCommentaryInputFromBall(d1.ball, d1.scorecard),
      },
      hallucinatingProvider,
    );

    expect(res.source).toBe('FALLBACK');
    expect(res.text.includes('999')).toBe(false);
    expect(res.text.includes('FOUR')).toBe(true);

    // Persisted on BOTH BallCommentary and Ball
    const persisted = await prisma.ballCommentary.findUnique({
      where: { matchId_seq: { matchId: MATCH_ID, seq: d1.seq } },
    });
    expect(persisted?.status).toBe('READY');
    expect(persisted?.text).toBe(res.text);

    await new Promise((r) => setTimeout(r, 150));
    const wsComm = events.find((e) => e.type === 'commentary' && e.seq === d1.seq);
    expect(wsComm?.commentary).toBe(res.text);

    ws.close(1000);
  });

  it('answers Ask the Match strictly from PostgreSQL and refuses unanswerable questions', async () => {
    // Add a SIX and a WIDE so stats are rich
    await scoring.playNextDelivery(MATCH_ID, { outcome: 'SIX' });
    await scoring.playNextDelivery(MATCH_ID, { outcome: 'WIDE' });

    const topRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/ask`,
      payload: { question: 'Who is the top scorer?' },
    });
    expect(topRes.statusCode).toBe(200);
    expect(topRes.json().refused).toBe(false);
    expect(topRes.json().answer).toContain('R. Sharma');
    expect(topRes.json().answer).toContain('10 runs');

    const extrasRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/ask`,
      payload: { question: 'How many extras?' },
    });
    expect(extrasRes.statusCode).toBe(200);
    expect(extrasRes.json().answer).toContain('1 wides');

    // Out-of-scope questions MUST be refused with zero invented numbers
    const winnerRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/ask`,
      payload: { question: 'Who will win this match?' },
    });
    expect(winnerRes.statusCode).toBe(200);
    expect(winnerRes.json().refused).toBe(true);
    expect(winnerRes.json().answer).not.toMatch(/\d/);

    const weatherRes = await app.inject({
      method: 'POST',
      url: `/api/matches/${MATCH_ID}/ask`,
      payload: { question: 'What is the weather forecast tomorrow?' },
    });
    expect(weatherRes.statusCode).toBe(200);
    expect(weatherRes.json().refused).toBe(true);

    // Even if a mock LLM returns a bogus non-allowlisted intent, Ask refuses safely!
    const rogueProvider: LLMProvider = {
      name: 'GEMINI',
      model: 'mock-rogue',
      async moderateChat() {
        return {
          allowed: true,
          category: 'clean',
          confidence: 1,
          reason: null,
          provider: 'GEMINI',
        };
      },
      async generateCommentary() {
        return 'ok';
      },
      async interpretQuestion() {
        return { intent: 'DROP_TABLE_USERS' as never };
      },
      async generateInningsSummary() {
        return { summaryText: 'ok', highlights: ['a', 'b', 'c'] };
      },
    };
    const rogueAsk = createAskService(prisma, { provider: rogueProvider });
    const rogueResult = await rogueAsk.askMatch({
      matchId: MATCH_ID,
      question: 'Who is the top scorer?',
    });
    expect(rogueResult.refused).toBe(true);

    // Audit log saved
    const logCount = await prisma.aiInteractionLog.count({ where: { matchId: MATCH_ID } });
    expect(logCount).toBeGreaterThanOrEqual(4);
  });

  it('generates exactly 3 grounded highlights on innings summary and rejects hallucinated numbers', async () => {
    // Finish the 1-over innings (4 legal balls left: 10+1=11 so far)
    for (let i = 0; i < 4; i += 1) {
      await app.inject({
        method: 'POST',
        url: `/api/matches/${MATCH_ID}/simulate`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { action: 'step', outcome: 'TWO' },
      });
    }

    // Total = 4 + 6 + 1 + 8 = 19/0 in 1.0 over
    const ws = new WebSocket(`${wsUrl}?matchId=${MATCH_ID}`);
    const events: Array<{ type: string; highlights?: string[]; summaryText?: string }> = [];
    ws.on('message', (d) => events.push(JSON.parse(String(d))));
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    await new Promise((r) => setTimeout(r, 100));

    // Hallucinated summary MUST be rejected & replaced with deterministic 3 highlights
    const badProvider: LLMProvider = {
      name: 'GEMINI',
      model: 'mock-bad-summary',
      async moderateChat() {
        return {
          allowed: true,
          category: 'clean',
          confidence: 1,
          reason: null,
          provider: 'GEMINI',
        };
      },
      async generateCommentary() {
        return '';
      },
      async interpretQuestion() {
        return { intent: 'OUT_OF_SCOPE' };
      },
      async generateInningsSummary() {
        return {
          summaryText: 'IND scored 240/3 in 20 overs.',
          highlights: ['Fake stat 240', 'Fake stat 150', 'Fake stat 88'],
        };
      },
    };

    const res = await processInningsSummaryJob(
      prisma,
      { matchId: MATCH_ID, cycle: 1, inningsNumber: 1 },
      badProvider,
    );

    expect(res).not.toBeNull();
    expect(res?.provider).toBe('FALLBACK');
    expect(res?.highlights).toHaveLength(3);
    expect(res?.summaryText).toContain('19/0');
    expect(res?.summaryText).not.toContain('240');

    // GET /api/matches/:id/summaries serves persisted result
    const sumRes = await app.inject({
      method: 'GET',
      url: `/api/matches/${MATCH_ID}/summaries`,
    });
    expect(sumRes.statusCode).toBe(200);
    expect(sumRes.json().summaries).toHaveLength(1);
    expect(sumRes.json().summaries[0].highlights).toHaveLength(3);

    await new Promise((r) => setTimeout(r, 150));
    const wsSum = events.find((e) => e.type === 'innings_summary');
    expect(wsSum?.highlights).toHaveLength(3);

    ws.close(1000);
  });

  it('recovers gracefully when AI background jobs fail (provider throws)', async () => {
    const throwingProvider: LLMProvider = {
      name: 'GEMINI',
      model: 'mock-crash',
      async moderateChat() {
        throw new Error('Gemini 500');
      },
      async generateCommentary() {
        throw new Error('Gemini timeout');
      },
      async interpretQuestion() {
        throw new Error('Gemini timeout');
      },
      async generateInningsSummary() {
        throw new Error('Gemini 503');
      },
    };

    const sumRes = await processInningsSummaryJob(
      prisma,
      { matchId: MATCH_ID, cycle: 1, inningsNumber: 1 },
      throwingProvider,
    );
    expect(sumRes?.provider).toBe('FALLBACK');
    expect(sumRes?.highlights).toHaveLength(3);

    const ball = await prisma.ball.findFirst({ where: { matchId: MATCH_ID, seq: 1 } });
    const innings = await prisma.innings.findUnique({
      where: { matchId_cycle_inningsNumber: { matchId: MATCH_ID, cycle: 1, inningsNumber: 1 } },
    });
    expect(ball).not.toBeNull();
    expect(innings).not.toBeNull();

    const commRes = await processCommentaryJob(
      prisma,
      {
        matchId: MATCH_ID,
        cycle: 1,
        seq: 1,
        input: {
          seq: 1,
          overLabel: '0.1',
          eventCode: '4',
          runsTotal: 4,
          runsBat: 4,
          runsExtras: 0,
          extraType: 'NONE',
          isWicket: false,
          wicketType: null,
          strikerName: 'R. Sharma',
          bowlerName: 'P. Cummins',
          battingTeam: 'IND',
          scoreRuns: 4,
          scoreWickets: 0,
          scoreOvers: '0.1',
        },
      },
      throwingProvider,
    );
    expect(commRes.source).toBe('FALLBACK');
    expect(commRes.text).toContain('FOUR');
  });
});
