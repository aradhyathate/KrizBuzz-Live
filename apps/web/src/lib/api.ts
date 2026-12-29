import type {
  AskResponse,
  AuthResponse,
  BallsResponse,
  ChatMessageDto,
  LeaderboardResponse,
  LiveScoreMatchDto,
  LiveScoresResponse,
  MatchesResponse,
  MatchSummaryDto,
  PredictionDto,
  PredictionResponse,
  SimulateRequest,
  SubmitPredictionRequest,
} from '@krikbuzz/contracts';

const DEFAULT_API_URL = 'http://localhost:4000';
const DEFAULT_WS_URL = 'ws://localhost:4000/ws';

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL;
  return (configured && configured.trim().length > 0 ? configured : DEFAULT_API_URL).replace(
    /\/$/,
    '',
  );
}

export function getWsBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_WS_URL;
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  if (typeof window !== 'undefined' && window.location.protocol === 'https:') {
    return DEFAULT_WS_URL.replace(/^ws:/, 'wss:');
  }
  return DEFAULT_WS_URL;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(
  path: string,
  options?: RequestInit & { token?: string | null },
): Promise<T> {
  const headers = new Headers(options?.headers);
  if (options?.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (options?.token) {
    headers.set('authorization', `Bearer ${options.token}`);
  }

  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    ...options,
    headers,
    cache: 'no-store',
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
  };

  if (!response.ok) {
    throw new ApiClientError(
      response.status,
      payload.error ?? 'HTTP_ERROR',
      payload.message ?? `Request failed (${response.status})`,
    );
  }

  return payload as T;
}

export interface MatchDetailResponse {
  match: MatchSummaryDto & {
    currentLegalBall: number;
    tossSummary: string | null;
  };
  externalMatch?: LiveScoreMatchDto | null;
}

export interface InningsSummaryItem {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  summaryText: string;
  highlights: string[];
  provider: string;
  createdAt: string;
}

export const krikApi = {
  signup(input: { email: string; password: string; name: string }): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  login(input: { email: string; password: string }): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  me(token: string): Promise<{ user: AuthResponse['user'] }> {
    return requestJson('/api/auth/me', { token });
  },

  listMatches(): Promise<MatchesResponse> {
    return requestJson<MatchesResponse>('/api/matches');
  },

  getLiveScores(): Promise<LiveScoresResponse> {
    return requestJson<LiveScoresResponse>('/api/live-scores');
  },

  getMatch(matchId: string): Promise<MatchDetailResponse> {
    return requestJson<MatchDetailResponse>(`/api/matches/${encodeURIComponent(matchId)}`);
  },

  getBalls(matchId: string, since = 0, limit = 200): Promise<BallsResponse> {
    return requestJson<BallsResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}&limit=${limit}`,
    );
  },

  getLeaderboard(matchId: string): Promise<LeaderboardResponse> {
    return requestJson<LeaderboardResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    );
  },

  getMyPredictions(matchId: string, token: string): Promise<{ predictions: PredictionDto[] }> {
    return requestJson(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`, { token });
  },

  submitPrediction(
    matchId: string,
    token: string,
    input: SubmitPredictionRequest,
  ): Promise<PredictionResponse> {
    return requestJson<PredictionResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        token,
        body: JSON.stringify(input),
      },
    );
  },

  getChat(matchId: string, limit = 60): Promise<{ messages: ChatMessageDto[] }> {
    return requestJson(`/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`);
  },

  postChat(matchId: string, token: string, text: string): Promise<{ message: ChatMessageDto }> {
    return requestJson(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
      method: 'POST',
      token,
      body: JSON.stringify({ text }),
    });
  },

  askMatch(
    matchId: string,
    question: string,
    token?: string | null,
  ): Promise<AskResponse & { intent?: string }> {
    return requestJson(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      token,
      body: JSON.stringify({ question }),
    });
  },

  getSummaries(matchId: string): Promise<{ summaries: InningsSummaryItem[] }> {
    return requestJson(`/api/matches/${encodeURIComponent(matchId)}/summaries`);
  },

  simulate(
    matchId: string,
    token: string,
    input: Partial<SimulateRequest>,
  ): Promise<Record<string, unknown>> {
    return requestJson(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
      method: 'POST',
      token,
      body: JSON.stringify(input),
    });
  },
};
