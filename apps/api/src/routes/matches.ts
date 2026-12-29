import { ballsQuerySchema } from '@krikbuzz/contracts';
import type { FastifyPluginAsync } from 'fastify';
import { getPrisma } from '../db/prisma.js';
import { AppError } from '../lib/errors.js';
import { createMatchRepository } from '../repositories/match.repository.js';
import { createReplayService } from '../services/replay.service.js';
import { ensureMatchSynced } from '../services/live-scores-sync.service.js';
import { toScorecardDto } from '../services/scoring-engine.service.js';

export const matchesRoutes: FastifyPluginAsync = async (app) => {
  const prisma = getPrisma();
  const matchRepo = createMatchRepository(prisma);
  const replayService = createReplayService(prisma);

  // Required contract: GET /api/matches
  app.get('/api/matches', async (_request, reply) => {
    const list = await matchRepo.listAll();
    const matches = list.map((match) => {
      const activeInnings =
        match.innings.find(
          (i) => i.cycle === match.currentCycle && i.inningsNumber === match.currentInnings,
        ) ?? match.innings[0];

      return {
        id: match.id,
        title: match.title,
        teamA: match.teamA,
        teamB: match.teamB,
        shortA: match.shortA,
        shortB: match.shortB,
        venue: match.venue,
        oversPerInnings: match.oversPerInnings,
        status: match.status,
        isDemo: match.isDemo,
        currentCycle: match.currentCycle,
        currentSeq: match.currentSeq,
        currentInnings: match.currentInnings === 2 ? 2 : 1,
        currentOver: match.currentOver,
        scorecard: activeInnings ? toScorecardDto(activeInnings, match.oversPerInnings) : null,
      };
    });

    return reply.code(200).send({ matches });
  });

  // Supporting endpoint: GET /api/matches/:id (lazily syncs real CricketData.org matches)
  app.get<{ Params: { id: string } }>('/api/matches/:id', async (request, reply) => {
    const { match, externalMatch } = await ensureMatchSynced(prisma, request.params.id);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${request.params.id}" was not found.`);
    }

    const activeInnings = await matchRepo.getActiveInnings(
      match.id,
      match.currentCycle,
      match.currentInnings,
    );

    return reply.code(200).send({
      match: {
        id: match.id,
        title: match.title,
        teamA: match.teamA,
        teamB: match.teamB,
        shortA: match.shortA,
        shortB: match.shortB,
        venue: match.venue,
        oversPerInnings: match.oversPerInnings,
        status: match.status,
        isDemo: match.isDemo,
        currentCycle: match.currentCycle,
        currentSeq: match.currentSeq,
        currentInnings: match.currentInnings === 2 ? 2 : 1,
        currentOver: match.currentOver,
        currentLegalBall: match.currentLegalBall,
        tossSummary: match.tossSummary,
        scorecard: activeInnings ? toScorecardDto(activeInnings, match.oversPerInnings) : null,
      },
      externalMatch,
    });
  });

  // Required contract: GET /api/matches/:id/balls?since=<seq> -> { "balls": [...] }
  app.get<{ Params: { id: string } }>('/api/matches/:id/balls', async (request, reply) => {
    const matchId = request.params.id;
    const { match } = await ensureMatchSynced(prisma, matchId);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }

    const query = ballsQuerySchema.parse(request.query);
    const balls = await replayService.getBallDtosSince(matchId, query.since, query.limit);
    return reply.code(200).send({ balls });
  });
};
