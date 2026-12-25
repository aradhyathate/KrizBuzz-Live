import { describe, expect, it } from 'vitest';
import {
  healthResponseSchema,
  signupRequestSchema,
  submitPredictionRequestSchema,
  wsBallEventSchema,
} from '../src/index.js';

describe('contracts smoke checks', () => {
  it('validates exact health contract', () => {
    expect(healthResponseSchema.parse({ status: 'ok' })).toEqual({ status: 'ok' });
    expect(healthResponseSchema.safeParse({ status: 'healthy' }).success).toBe(false);
  });

  it('normalizes signup email and strips unknown role fields', () => {
    const parsed = signupRequestSchema.parse({
      email: '  FAN@Example.COM ',
      password: 'Password123!',
      name: '  Aarav  ',
      role: 'admin',
    });
    expect(parsed).toEqual({
      email: 'fan@example.com',
      password: 'Password123!',
      name: 'Aarav',
    });
    expect('role' in parsed).toBe(false);
  });

  it('validates prediction bucket contract', () => {
    expect(
      submitPredictionRequestSchema.parse({ innings: 1, over: 5, bucket: '6-10' }),
    ).toBeDefined();
    expect(
      submitPredictionRequestSchema.safeParse({ innings: 1, over: 5, bucket: '0-6' }).success,
    ).toBe(false);
  });

  it('validates WS ball event contract with type and seq', () => {
    const parsed = wsBallEventSchema.parse({
      type: 'ball',
      matchId: 'demo',
      cycle: 1,
      seq: 1,
      replayed: false,
      ball: {
        seq: 1,
        cycle: 1,
        innings: 1,
        over: 1,
        ballInOver: 1,
        overLabel: '0.1',
        striker: { id: 'p1', name: 'R. Sharma' },
        nonStriker: { id: 'p2', name: 'V. Kohli' },
        bowler: { id: 'p3', name: 'P. Cummins' },
        runsBat: 4,
        runsExtras: 0,
        runsTotal: 4,
        extraType: 'NONE',
        isLegal: true,
        isWicket: false,
        wicketType: null,
        eventCode: '4',
        commentary: null,
        commentaryStatus: 'PENDING',
        createdAt: new Date().toISOString(),
      },
      scorecard: {
        inningsNumber: 1,
        battingTeam: 'IND',
        bowlingTeam: 'AUS',
        runs: 4,
        wickets: 0,
        legalBalls: 1,
        overs: '0.1',
        runRate: 24,
        extras: 0,
        targetRuns: null,
      },
    });
    expect(parsed.type).toBe('ball');
    expect(parsed.seq).toBe(1);
  });
});
