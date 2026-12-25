# Krikbuzz Live — Phase-Wise Implementation Plan

> **Strategy:** Vertical slices delivering testable milestones with strict verification gates at the end of every phase. Required contracts and evaluation criteria are mapped explicitly to each phase.

---

## Requirement Coverage Matrix

| Req ID | Requirement Summary | Primary Phase | Test Verification |
|---|---|---|---|
| **M1** | Auth (`signup`/`login`), Bearer JWT, `fan` & `admin` server-enforced | Phase 2 | Vitest contract tests (`401`/`403` on simulate, role strip on signup) |
| **M2** | Sequenced deliveries, exact runs/wickets/overs (legal only)/run rate | Phase 1 & 3 | Vitest cricket engine + DB transaction tests |
| **M3** | WS fan-out `< 1s` (50 clients), reconnect replay with `since=<seq>` | Phase 3 & 9 | 50-client WS load script + reconnect order/dedup test + Playwright |
| **M4** | Next-over predictions (`0-5`/`6-10`/`11+`), locking, 1/fan/over, 10/3/0 scoring, leaderboard | Phase 4 | Vitest race/lock/scoring tests + UI E2E |
| **M5** | Realtime chat, 5 msgs/10s RL (`429`), AI moderation block (`422`) | Phase 5 | Vitest RL/moderation tests + WS broadcast test |
| **M6a** | Async 1-line AI commentary from ball data only (non-blocking) | Phase 6 | Vitest worker test + fallback test + latency check |
| **M6b** | Grounded "Ask the match" never inventing numbers + refusal | Phase 6 | Vitest numeric guardrail + refusal suite |
| **M7** | Responsive mobile UI, loading/empty/error states, keyboard & screen reader | Phase 7 | Playwright mobile/desktop + a11y checks |
| **G1** | Scale WS hub across 2 instances with Redis pub/sub | Phase 3 & 9 | Dual-instance Docker test (write on #1, receive on #2) |
| **G2** | AI innings summary with 3 highlights on innings end | Phase 6 | Vitest innings completion + summary guardrail test |
| **Bonus 1** | Push notifications for wickets | Phase 8 | Service worker + VAPID subscription contract tests |
| **Bonus 2** | PWA offline scorecard | Phase 8 | Playwright offline mode test showing cached scorecard |
| **Bonus 3** | Voice "Ask the match" | Phase 8 | Component test w/ mocked SpeechRecognition + fallback test |

---

## Phase-Wise Checklist

### Phase 0 — Monorepo Foundation & Infrastructure
- [ ] Initialize `pnpm` workspaces (`apps/web`, `apps/api`, `packages/db`, `packages/shared`)
- [ ] Configure shared `tsconfig.base.json`, ESLint, Prettier, root scripts (`dev`, `build`, `typecheck`, `test`, `test:e2e`)
- [ ] Add `docker-compose.yml` with PostgreSQL 16 and Redis 7 (plus healthchecks)
- [ ] Create `.env.example` documenting all required vars (no real secrets) and `.gitignore`
- [ ] Implement `apps/api/src/config/env.ts` (Zod env validation)
- [ ] Implement `GET /api/health` returning `{ "status": "ok" }` and `GET /api/health/ready`
- [ ] Smoke check: DB and Redis connect cleanly; Vitest runs green

### Phase 1 — Shared Domain, Data Model & Seed
- [ ] Author `packages/db/prisma/schema.prisma` matching [DATA_MODEL.md](./DATA_MODEL.md)
- [ ] Generate initial Prisma migration & singleton client export in `packages/db`
- [ ] Author `packages/shared/src/contracts/` (Zod schemas for all HTTP & WS payloads)
- [ ] Implement pure cricket rules in `packages/shared/src/cricket/` (legal balls, extras, overs `"X.Y"`, run rate, strike rotation, wicket credit, innings completion)
- [ ] Implement prediction bucket helpers in `packages/shared/src/predictions/` (mapping + 10/3/0 scoring)
- [ ] Write `packages/db/prisma/seed.ts` seeding match `demo`, 2 squads (11 players each), 1 `admin` user, and sample `fan` test user
- [ ] Unit test cricket scoring & prediction math thoroughly with Vitest

### Phase 2 — Authentication & Role Enforcement (M1)
- [ ] Implement password hashing (`argon2` or `bcryptjs`) and JWT sign/verify helpers
- [ ] Implement Fastify auth plugin (`requireAuth`, `requireRole('ADMIN')`)
- [ ] Implement `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`
- [ ] Enforce role stripping on signup (`FAN` always) and generic `401` on bad credentials
- [ ] Add Vitest contract tests: signup, duplicate email `409`, login, invalid token `401`, role guard `403`

### Phase 3 — Ball Engine, Simulator & Realtime WS Hub (M2, M3, G1)
- [ ] Implement `ball-engine.service.ts` with transactional PG row lock (`FOR UPDATE`), monotonic `seq`, materialized `Innings` + `PlayerInningsStats` updates, demo cycle rollover (`match_reset`)
- [ ] Implement `replay.service.ts` (Redis Sorted Set hot buffer + PG fallback strictly ordered by `seq ASC`)
- [ ] Implement `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>`
- [ ] Implement native `ws` hub (`/ws?matchId=<id>&since=<seq>`) with:
  - Subscribe-before-replay buffering (`liveBuffer`)
  - Strictly monotonic `lastSentSeq` deduplication
  - `replay_complete` transition marker
  - Pre-serialized frame fan-out & `bufferedAmount` backpressure protection
  - `15s` ping/pong heartbeat
- [ ] Bridge all match events via Redis Pub/Sub `krikbuzz:match:{id}:events` (enabling **G1** multi-instance fan-out)
- [ ] Implement `simulator.service.ts` + leader-locked `simulator.worker.ts` (Redis lease `krikbuzz:lock:sim:demo`, default `2500ms`, infinite cycle loop)
- [ ] Implement `POST /api/matches/:id/simulate` (`ADMIN` only: `step`, `start`, `pause`, `reset`, `complete_over`, `complete_innings`)
- [ ] Add `maintenance.worker.ts` for old demo cycle pruning while preserving monotonic `seq`
- [ ] Add Vitest integration tests: `seq` ordering, extras/overs correctness, replay-before-live gaplessness, `403` on non-admin simulate

### Phase 4 — Predictions & Live Leaderboard (M4)
- [ ] Implement `prediction.service.ts`: over locking check (server authoritative), unique constraint handling (`409`), idempotent batch scoring
- [ ] Implement `prediction-scoring` BullMQ worker triggered on over completion
- [ ] Implement `leaderboard.service.ts`: DB source of truth + Redis ZSET read-through cache + WS `leaderboard` / `prediction_update` broadcasts
- [ ] Implement `POST /api/matches/:id/predictions`, `GET /api/matches/:id/predictions/me`, `GET /api/matches/:id/leaderboard`
- [ ] Add Vitest tests: exact (10), adjacent (3), miss (0), double-prediction `409`, locked-over `409`, concurrent submission race, tie-breaking

### Phase 5 — Realtime Fan Chat, Rate Limiting & Moderation (M5)
- [ ] Implement atomic Redis Lua sliding-window rate limiter (`5` messages / `10,000 ms` per `(matchId, userId)`) returning `429` + `Retry-After`
- [ ] Implement `moderation.service.ts` (deterministic pre-filter + `LLMProvider.moderateChat` w/ timeout & fail mode)
- [ ] Persist blocked attempts to `ModerationLog` (redacted excerpt) and return `422 MESSAGE_BLOCKED`
- [ ] Implement `POST /api/matches/:id/chat` & `GET /api/matches/:id/chat`, publishing clean messages over Redis Pub/Sub to WS `type: "chat"`
- [ ] Add Vitest tests: 6th message in 10s → `429`, abusive message → `422` (not persisted/broadcast), clean message → `201` + WS delivery

### Phase 6 — Grounded AI: Commentary, Ask & Innings Summary (M6, G2)
- [ ] Implement `LLMProvider` interface (`apps/api/src/ai/provider.ts`)
- [ ] Implement `GeminiProvider` (official SDK/REST, timeouts, structured JSON output) and deterministic `FallbackProvider`
- [ ] Implement `guardrails.ts`: strict numeric verification regex against Fact Pack + out-of-scope refusal + single-line formatter
- [ ] Implement `ai-commentary` BullMQ worker (M6a): updates `Ball.commentaryText` asynchronously, broadcasts WS `commentary`, never delays `ball`
- [ ] Implement `ask.service.ts` & `POST /api/matches/:id/ask` (M6b): intent scope check → deterministic SQL Fact Pack → Gemini → numeric verifier → `AiInteractionLog`
- [ ] Implement `ai-innings-summary` BullMQ worker (G2) & `GET /api/matches/:id/summaries`: generates summary + exactly 3 grounded highlights on innings end
- [ ] Add Vitest tests: hallucinated number rejection, unanswerable question refusal, Gemini timeout fallback, commentary non-blocking check, 3-highlight innings summary

### Phase 7 — Frontend Match Centre, TanStack Query, GSAP 3 (`@gsap/react`) & Three.js (M7)
- [ ] Set up Next.js App Router, Tailwind CSS, `shadcn/ui`, dark/broadcast-grade design tokens, mobile-first layout
- [ ] Configure TanStack Query (`QueryProvider`, `query-keys.ts`, typed `useMatchQueries` hooks & mutation error handling)
- [ ] Build `useMatchSocket.ts` (reconnect backoff w/ jitter, `since=<lastSeq>`, dedup `Map<seq>`, monotonic merge into TanStack Query cache, replay coalescing flag, connection badge)
- [ ] Build `match-store.ts` & `auth-store.ts`
- [ ] Build centralized motion layer per [MOTION_DESIGN.md](./MOTION_DESIGN.md) (`gsap-registry.ts`: register `ScrollTrigger` & `useGSAP`, single `gsap.ticker` loop, `gsap.matchMedia()` reduced-motion guard, `contextSafe` event handlers)
- [ ] Build lazy-loaded Three.js 2.5D `BallTrajectory3D` micro-canvas (`next/dynamic`, `ssr: false`, `dpr <= 2`, pre-allocated particle pool, explicit disposal, pause when hidden/offscreen, `webglcontextlost` `<PitchFallbackSVG />` fallback)
- [ ] Build UI views with loading skeletons, empty states, error states, keyboard nav, and `aria-live="polite"`:
  - Auth pages (`/login` with signup toggle)
  - Match lobby (`/`) & live match centre (`/matches/[id]`)
  - Scoreboard hero (with GSAP `quickTo` tilt + live run/over ticks)
  - Ball-by-ball feed (with GSAP `ScrollTrigger` reveals + async commentary badges + G2 innings summary card)
  - Prediction card + lock state + live leaderboard
  - Fan chat panel (showing `422` moderation & `429` cooldown feedback)
  - "Ask the match" panel with grounded/refused badges
  - Admin simulator control page (`/admin`)

### Phase 8 — Bonus Features (Push, Offline PWA, Voice Ask)
- [ ] **PWA Offline Scorecard:** `manifest.json`, `sw.js` app-shell cache, IndexedDB latest scorecard persistence, offline indicator banner
- [ ] **Wicket Push Notifications:** VAPID key generation env docs, `PushSubscription` routes, BullMQ `push-notifications` worker triggered on `isWicket === true`, `404/410` auto-prune, opt-in toggle UI
- [ ] **Voice "Ask the match":** `useVoiceAsk` hook using Web Speech API (`SpeechRecognition`), mic button with listening indicator, transcript auto-fill, graceful fallback when unsupported

### Phase 9 — Dual-Instance Scaling, Load Benchmark & Deployment Prep (G1)
- [ ] Update `docker-compose.yml` to run **2 `api` instances** (`api-1`, `api-2`) + `worker` + `web` + `postgres` + `redis` behind an Nginx/Caddy WS proxy (or dual-port test harness)
- [ ] Build `tests/load/ws-fanout.mjs`: connect **50 concurrent clients** (split across `api-1` and `api-2` for G1), emit balls, assert P99 end-to-end delivery `< 1s`, verify zero missing/out-of-order `seq`, test mid-stream disconnect + `?since=<seq>` replay
- [ ] Write Playwright E2E suite (`tests/e2e/`): auth flow, live score updates, offline/reconnect replay, prediction submit & lock, chat `422`/`429`, Ask match, mobile `375px` layout, offline PWA scorecard
- [ ] Security audit pass: zero secrets in repo/git history, verify CORS/CSP/security headers, verify incognito live URL
- [ ] Author final `README.md` with setup, `.env.example`, test logins, feature status matrix, and AI usage log

---

## Verification & Exit Criteria

- All required contract tests pass in CI (`pnpm typecheck && pnpm test`).
- 50-client WebSocket benchmark records **100% delivery, strictly increasing `seq`, P99 `< 1000ms`**.
- Disconnect/reconnect test recovers **100% of missed balls in order before live balls**.
- Dual-instance G1 test proves a ball committed via Instance #1 reaches a socket attached to Instance #2.
- Playwright E2E suite passes on Chromium (desktop + mobile viewport) with zero uncaught console errors.
