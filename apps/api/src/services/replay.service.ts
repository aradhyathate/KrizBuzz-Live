import type { BallDto, ScorecardDto } from '@krikbuzz/contracts';
import type { PrismaClient } from '@prisma/client';
import { createBallRepository } from '../repositories/ball.repository.js';
import { toBallDto, toScorecardDto } from './scoring-engine.service.js';

export interface ReplayedBallEnvelope {
  type: 'ball';
  matchId: string;
  cycle: number;
  seq: number;
  replayed: true;
  ball: BallDto;
  scorecard: ScorecardDto;
}

export function createReplayService(prisma: PrismaClient) {
  const ballsRepo = createBallRepository(prisma);

  /**
   * Reads persisted balls strictly after `since`, ordered by `seq ASC`, in bounded pages
   * so reconnecting clients never miss a delivery even across large gaps.
   */
  async function getBallsForReplay(
    matchId: string,
    since: number,
    options?: { maxSeq?: number; pageSize?: number },
  ): Promise<ReplayedBallEnvelope[]> {
    const match = await prisma.match.findUnique({ where: { id: matchId } });
    if (!match) return [];

    const pageSize = options?.pageSize ?? 250;
    const maxSeq = options?.maxSeq;
    const results: ReplayedBallEnvelope[] = [];
    let cursor = since;

    const inningsCache = new Map<string, Awaited<ReturnType<typeof prisma.innings.findUnique>>>();

    while (true) {
      const batch = await ballsRepo.getBallsSince(matchId, cursor, pageSize);
      const filtered = maxSeq !== undefined ? batch.filter((b) => b.seq <= maxSeq) : batch;
      if (filtered.length === 0) break;

      for (const row of filtered) {
        const key = `${row.cycle}:${row.inningsNumber}`;
        let innings = inningsCache.get(key);
        if (innings === undefined) {
          innings = await prisma.innings.findUnique({
            where: {
              matchId_cycle_inningsNumber: {
                matchId,
                cycle: row.cycle,
                inningsNumber: row.inningsNumber,
              },
            },
          });
          inningsCache.set(key, innings);
        }
        if (!innings) continue;

        const ballDto = toBallDto({
          ball: row,
          striker: row.striker,
          nonStriker: row.nonStriker,
          bowler: row.bowler,
          innings,
          commentaryText: row.commentary?.text ?? row.commentaryText,
        });

        results.push({
          type: 'ball',
          matchId,
          cycle: row.cycle,
          seq: row.seq,
          replayed: true,
          ball: ballDto,
          scorecard: toScorecardDto(innings, match.oversPerInnings),
        });
      }

      const lastBatchRow = filtered[filtered.length - 1];
      if (!lastBatchRow) break;
      cursor = lastBatchRow.seq;
      if (batch.length < pageSize || (maxSeq !== undefined && cursor >= maxSeq)) break;
    }

    return results;
  }

  async function getBallDtosSince(matchId: string, since: number, limit = 200): Promise<BallDto[]> {
    const match = await prisma.match.findUnique({ where: { id: matchId } });
    if (!match) return [];

    const rows = await ballsRepo.getBallsSince(matchId, since, limit);
    const inningsMap = new Map<string, Awaited<ReturnType<typeof prisma.innings.findUnique>>>();

    const dtos: BallDto[] = [];
    for (const row of rows) {
      const key = `${row.cycle}:${row.inningsNumber}`;
      let innings = inningsMap.get(key);
      if (innings === undefined) {
        innings = await prisma.innings.findUnique({
          where: {
            matchId_cycle_inningsNumber: {
              matchId,
              cycle: row.cycle,
              inningsNumber: row.inningsNumber,
            },
          },
        });
        inningsMap.set(key, innings);
      }
      if (!innings) continue;

      dtos.push(
        toBallDto({
          ball: row,
          striker: row.striker,
          nonStriker: row.nonStriker,
          bowler: row.bowler,
          innings,
          commentaryText: row.commentary?.text ?? row.commentaryText,
        }),
      );
    }
    return dtos;
  }

  return {
    getBallsForReplay,
    getBallDtosSince,
  };
}
