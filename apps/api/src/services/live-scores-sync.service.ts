import type { LiveScoreMatchDto } from '@krikbuzz/contracts';
import type { Match, MatchStatus, PrismaClient } from '@prisma/client';
import { getWorldLiveScores } from './live-scores.service.js';

export function oversFloatToLegalBalls(overs: number): number {
  if (!Number.isFinite(overs) || overs <= 0) return 0;
  const whole = Math.floor(overs);
  const frac = Math.round((overs - whole) * 10);
  const extraBalls = Math.min(5, Math.max(0, frac));
  return whole * 6 + extraBalls;
}

function oversPerInningsForFormat(format: LiveScoreMatchDto['format']): number {
  if (format === 'TEST') return 90;
  if (format === 'ODI') return 50;
  return 20;
}

function toPrismaMatchStatus(state: LiveScoreMatchDto['matchState']): MatchStatus {
  if (state === 'LIVE') return 'LIVE';
  if (state === 'RESULT') return 'COMPLETED';
  return 'UPCOMING';
}

function shortCodeFor(match: LiveScoreMatchDto, index: 0 | 1): string {
  const info = match.teamInfo[index];
  if (info?.shortName) return info.shortName.slice(0, 6).toUpperCase();
  const team = match.teams[index] ?? (index === 0 ? 'T1' : 'T2');
  return (
    team
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase() || (index === 0 ? 'T1' : 'T2')
  );
}

/**
 * Looks up a real match from the already-cached Redis live scores snapshot (0 extra API hits).
 */
export async function getLiveScoreMatchById(matchId: string): Promise<LiveScoreMatchDto | null> {
  if (!matchId || matchId === 'demo') return null;
  const feed = await getWorldLiveScores();
  if (!feed.enabled) return null;
  return feed.matches.find((m) => m.id === matchId) ?? null;
}

/**
 * Lazily upserts a real CricketData.org match into PostgreSQL (isDemo: false) so that
 * Chat, Predictions, Leaderboard, Ask AI, Push, and WS rooms all work natively on it.
 * Never modifies the "demo" match.
 */
export async function ensureMatchSynced(
  prisma: PrismaClient,
  matchId: string,
): Promise<{ match: Match | null; externalMatch: LiveScoreMatchDto | null }> {
  const existing = await prisma.match.findUnique({ where: { id: matchId } });
  if (existing?.isDemo) {
    return { match: existing, externalMatch: null };
  }

  const external = await getLiveScoreMatchById(matchId);
  if (!external) {
    return { match: existing, externalMatch: null };
  }

  const teamA = external.teams[0] ?? 'Team A';
  const teamB = external.teams[1] ?? 'Team B';
  const shortA = shortCodeFor(external, 0);
  const shortB = shortCodeFor(external, 1);
  const oversPerInnings = oversPerInningsForFormat(external.format);
  const status = toPrismaMatchStatus(external.matchState);

  const scoreCount = external.scores.length;
  // Prefer the in-progress innings (chasing team with overs < oversPerInnings in limited overs,
  // or the sole not-all-out innings in a Test), since CricketData.org cricScore does not always
  // order innings chronologically.
  let inProgressIndex = -1;
  if (external.matchState === 'LIVE') {
    if (external.format === 'TEST' && scoreCount >= 2) {
      const notAllOut = external.scores
        .map((s, idx) => ({ s, idx }))
        .filter(({ s }) => s.wickets < 10);
      if (notAllOut.length === 1) {
        inProgressIndex = notAllOut[0]!.idx;
      }
    } else if (external.format !== 'TEST') {
      inProgressIndex = external.scores.findIndex(
        (s) => s.overs > 0 && s.overs < oversPerInnings,
      );
    }
  }
  const activeIdx =
    inProgressIndex >= 0 ? inProgressIndex : scoreCount >= 2 ? scoreCount - 1 : 0;
  const currentInnings: 1 | 2 = scoreCount >= 2 ? 2 : 1;
  const primaryScore = external.scores[activeIdx] ?? external.scores[0] ?? null;
  const battingLegalBalls = primaryScore ? oversFloatToLegalBalls(primaryScore.overs) : 0;
  const currentOver = Math.max(1, Math.floor(battingLegalBalls / 6) + 1);

  const primaryIsTeamB =
    primaryScore &&
    primaryScore.inning.toLowerCase().includes(teamB.toLowerCase()) &&
    !primaryScore.inning.toLowerCase().includes(teamA.toLowerCase());
  const battingShort = primaryIsTeamB ? shortB : shortA;
  const bowlingShort = battingShort === shortA ? shortB : shortA;

  const saved = await prisma.match.upsert({
    where: { id: matchId },
    update: {
      title: external.name,
      teamA,
      teamB,
      shortA,
      shortB,
      venue: external.venue,
      oversPerInnings,
      status,
      currentInnings,
      currentOver,
      currentLegalBall: battingLegalBalls,
      battingTeam: battingShort,
      bowlingTeam: bowlingShort,
      tossSummary: external.status,
    },
    create: {
      id: matchId,
      title: external.name,
      teamA,
      teamB,
      shortA,
      shortB,
      venue: external.venue,
      oversPerInnings,
      status,
      isDemo: false,
      currentCycle: 1,
      currentSeq: 0,
      currentInnings,
      currentOver,
      currentLegalBall: battingLegalBalls,
      battingTeam: battingShort,
      bowlingTeam: bowlingShort,
      tossSummary: external.status,
    },
  });

  // Upsert up to 2 innings snapshots — put the active chasing innings last (inningsNumber: 2)
  // so the hero scoreboard always shows the live team at the crease.
  const orderedScores =
    external.scores.length >= 2 && activeIdx === 0
      ? [external.scores[1]!, external.scores[0]!]
      : external.scores.slice(0, 2);

  for (let i = 0; i < Math.min(2, orderedScores.length); i += 1) {
    const s = orderedScores[i]!;
    const innNum = i + 1;
    const isTeamB =
      s.inning.toLowerCase().includes(teamB.toLowerCase()) &&
      !s.inning.toLowerCase().includes(teamA.toLowerCase());
    const innBat = isTeamB ? shortB : shortA;
    const innBowl = innBat === shortA ? shortB : shortA;
    const innStatus =
      external.matchState === 'RESULT' || (innNum === 1 && orderedScores.length >= 2)
        ? 'COMPLETED'
        : 'IN_PROGRESS';

    await prisma.innings.upsert({
      where: {
        matchId_cycle_inningsNumber: {
          matchId: saved.id,
          cycle: saved.currentCycle,
          inningsNumber: innNum,
        },
      },
      update: {
        battingTeam: innBat,
        bowlingTeam: innBowl,
        runs: s.runs,
        wickets: s.wickets,
        legalBalls: oversFloatToLegalBalls(s.overs),
        status: innStatus,
      },
      create: {
        matchId: saved.id,
        cycle: saved.currentCycle,
        inningsNumber: innNum,
        battingTeam: innBat,
        bowlingTeam: innBowl,
        runs: s.runs,
        wickets: s.wickets,
        legalBalls: oversFloatToLegalBalls(s.overs),
        status: innStatus,
      },
    });
  }

  return { match: saved, externalMatch: external };
}
