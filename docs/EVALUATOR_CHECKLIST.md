# Krikbuzz Live — Final Evaluator & Submission Checklist

## 1. Before Publishing Repository
- [ ] Run `git init` and confirm `.env`, `apps/api/.env`, `*.pem`, `*.key`, `node_modules/`, `.next/`, `dist/` are excluded via `.gitignore`.
- [ ] Confirm zero real API keys, JWT secrets, VAPID private keys, or DB passwords appear in staged files or commit history.
- [ ] Push to a **public** GitHub repository created after the brief unlocked.
- [ ] Set real production environment variables (`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `CORS_ORIGIN`, `GEMINI_API_KEY`, `VAPID_*`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`) in your hosting provider(s).
- [ ] Run `prisma migrate deploy && pnpm db:seed` once against production PostgreSQL.
- [ ] Verify the live HTTPS / WSS URL works in an **incognito window** (no cached cookies/storage).

## 2. Required Contract Verification Matrix
- [x] `GET /api/health` → `{ "status": "ok" }`
- [x] `POST /api/auth/signup` `{ email, password, name }` → `201 { token, user }` (always `fan`)
- [x] `POST /api/auth/login` `{ email, password }` → `200 { token, user }` (Bearer JWT)
- [x] `GET /api/matches`
- [x] `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }`
- [x] `WebSocket /ws?matchId=<id>&since=<seq>` (`"type": "ball"` + increasing integer `"seq"`)
- [x] `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`"0-5"`, `"6-10"`, `"11+"`)
- [x] `GET /api/matches/:id/leaderboard`
- [x] `POST /api/matches/:id/chat` `{ text }` (`429` > 5/10s, `422` AI moderation)
- [x] `POST /api/matches/:id/ask` `{ question }` → `{ answer, ... }`
- [x] `POST /api/matches/:id/simulate` (strictly `admin` only)

## 3. Walkthrough Quick-Prep Answers

1. **How does a reconnecting fan get every missed ball without duplicates or gaps?**
   - On `/ws?matchId=<id>&since=<lastSeq>`, the server **subscribes to the Redis Pub/Sub channel and registers the socket in `REPLAYING` state BEFORE querying PostgreSQL** for missed balls (`seq > since`). Live events arriving during replay queue in a per-socket `liveBuffer`. After emitting all missed balls (`replayed: true`) and `replay_complete`, the server drains `liveBuffer`, dropping any `seq <= lastSentSeq`, and switches to `LIVE`. Any unexpected live gap (`seq > lastSentSeq + 1`) triggers automatic PostgreSQL recovery.
2. **How do you stop the AI from inventing stats?**
   - **Ask the Match** uses Gemini *strictly* to classify the question into an allowlisted JSON intent (`CURRENT_SCORE`, `TOP_SCORER`, `TOP_BOWLER`, etc., or `OUT_OF_SCOPE`). Answers are formatted deterministically from verified PostgreSQL queries — the LLM never writes numbers. **Commentary** and **G2 innings summaries** pass every numeric token (including suffixed ordinals like `"999th"`) through `verifyTextNumbersAgainstFacts()` and fall back to deterministic templates if any ungrounded number appears.
3. **What breaks first at 100,000 concurrent fans?**
   - First: **single-node WS fan-out** (fd limits, GC, CPU) → scale out 10–20 stateless WS gateways behind an LB with pre-serialized buffers + Redis Pub/Sub (or NATS/Kafka at >500k).
   - Second: **thundering-herd reconnect replays hitting PostgreSQL** → hot Redis replay buffers + client exponential backoff with jitter + PgBouncer.
   - Third: **sync AI/rate-limit load** → Redis caching of repeated Ask questions keyed by `(matchId, currentSeq, hash)` + sharded chat rooms.
   - Fourth: **leaderboard reads/sorts** → Redis ZSET updated once per completed over.

## 4. Verification Status Summary (Localhost)
- Vitest: **57 / 57 passed** (`contracts` 4/4, `web` 4/4, `api` 49/49)
- 50-client, 2-instance WS load test: **1000 / 1000 delivered**, `0` missing/duplicates/order errors, `p99 = 8 ms`
- Playwright E2E (Chrome, `375×812` & `1280×720`): **10 / 10 passed** in `9.2s`
- Live cloud URL: **Not deployed yet from this environment** (no cloud host credentials connected; ready via `docker-compose.prod.yml` or Vercel + Railway/Render/Fly).
