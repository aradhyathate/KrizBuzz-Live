export const queryKeys = {
  auth: {
    me: () => ['auth', 'me'] as const,
  },
  matches: {
    all: () => ['matches'] as const,
    detail: (matchId: string) => ['matches', matchId] as const,
    balls: (matchId: string) => ['matches', matchId, 'balls'] as const,
    leaderboard: (matchId: string) => ['matches', matchId, 'leaderboard'] as const,
    myPredictions: (matchId: string) => ['matches', matchId, 'predictions', 'me'] as const,
    chat: (matchId: string) => ['matches', matchId, 'chat'] as const,
    summaries: (matchId: string) => ['matches', matchId, 'summaries'] as const,
  },
  liveScores: {
    all: () => ['live-scores'] as const,
  },
} as const;
