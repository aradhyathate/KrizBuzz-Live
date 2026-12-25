import type { BallCommentary, CommentaryStatus, PrismaClient } from '@prisma/client';

export interface SaveCommentaryInput {
  matchId: string;
  seq: number;
  text: string;
  source: 'GEMINI' | 'FALLBACK';
  status: CommentaryStatus;
  model?: string | null;
  latencyMs?: number | null;
}

export function createCommentaryRepository(prisma: PrismaClient) {
  return {
    findByMatchAndSeq(matchId: string, seq: number): Promise<BallCommentary | null> {
      return prisma.ballCommentary.findUnique({
        where: { matchId_seq: { matchId, seq } },
      });
    },

    async saveResult(input: SaveCommentaryInput): Promise<BallCommentary> {
      return prisma.$transaction(async (tx) => {
        const commentary = await tx.ballCommentary.update({
          where: { matchId_seq: { matchId: input.matchId, seq: input.seq } },
          data: {
            text: input.text,
            source: input.source,
            status: input.status,
            model: input.model ?? null,
            latencyMs: input.latencyMs ?? null,
            attempts: { increment: 1 },
          },
        });

        await tx.ball.update({
          where: { matchId_seq: { matchId: input.matchId, seq: input.seq } },
          data: {
            commentaryText: input.text,
            commentarySource: input.source,
            commentaryStatus: input.status,
          },
        });

        return commentary;
      });
    },

    markFailed(matchId: string, seq: number, errorMessage: string): Promise<BallCommentary> {
      return prisma.ballCommentary.update({
        where: { matchId_seq: { matchId, seq } },
        data: {
          status: 'FAILED',
          errorMessage,
          attempts: { increment: 1 },
        },
      });
    },
  };
}
