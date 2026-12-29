# Krikbuzz Live

**Real-time, mobile-first AI cricket match centre** built for the **India AI Open — Full Stack Development** track.

Designed for match-night surges: sub-second native WebSocket fan-out across horizontally scaled API instances via Redis Pub/Sub, zero-gap sequence replay on reconnect, server-enforced over predictions and live leaderboard, shared-Redis rate-limited chat with AI moderation, non-blocking ball-by-ball AI commentary, strictly SQL-grounded "Ask the Match" Q&A, 3-highlight innings summaries, GSAP 3 + lazy Three.js motion visuals, and all three bonus features (Wicket Web Push, Offline PWA Scorecard, and Voice Ask the Match).

> **Stack:** Next.js 15 · TypeScript · Tailwind CSS · shadcn/ui · TanStack Query · GSAP 3 · Three.js · Fastify 5 · Native `ws` · PostgreSQL 16 · Prisma 6 · Redis 7 · BullMQ · Gemini API (`gemini-3.5-flash-lite`) · Vitest · Playwright

---

## Live Production Deployment

| Surface | URL | Host |
|---|---|---|
| **Web App (Landing)** | https://krizbuzz-live.vercel.app | Vercel (`main`, auto-deploy) |
| **Live Match Centre (`demo`)** | https://krizbuzz-live.vercel.app/matches/demo | Vercel |
| **Sign In / Sign Up** | https://krizbuzz-live.vercel.app/login | Vercel |
| **Admin Simulator Desk** | https://krizbuzz-live.vercel.app/admin | Vercel (server-enforced `admin`) |
| **REST API** | https://krizbuzz-api-production.up.railway.app | Railway (`Dockerfile.api`) |
| **Health / Readiness** | [`/api/health`](https://krizbuzz-api-production.up.railway.app/api/health) · [`/api/health/ready`](https://krizbuzz-api-production.up.railway.app/api/health/ready) | Railway |
| **World Live Cricket Feed** | [`/api/live-scores`](https://krizbuzz-api-production.up.railway.app/api/live-scores) | Railway (Redis-cached CricketData.org) |
| **WebSocket Hub** | `wss://krizbuzz-api-production.up.railway.app/ws?matchId=demo&since=<seq>` | Railway (persistent WSS) |

---

## Table of Contents

- [System Architecture](#system-architecture)
- [Engineering Highlights](#engineering-highlights)
- [UI & Design System](#ui--design-system)
- [Feature Status Matrix](#feature-status-matrix)
- [Preserved External Contracts](#preserved-external-contracts)
- [Monorepo Structure](#monorepo-structure)
- [Local Development Setup](#local-development-setup)
- [Environment Variables](#environment-variables)
- [Verification & Benchmark Results](#verification--benchmark-results)
- [Production Deployment](#production-deployment)
- [Evaluator Walkthrough Notes](#evaluator-walkthrough-notes)
- [Documentation Index](#documentation-index)
- [AI Usage Log](#ai-usage-log)

---

## System Architecture

```mermaid
flowchart LR
  subgraph Client["Web Client (Next.js 15 PWA)"]
    UI["Ivory & Sapphire UI\n(TanStack Query + GSAP 3 + Three.js)"]
    IDB["IndexedDB Offline Scorecard\n+ Service Worker + Web Push"]
  end

  subgraph Edge["API & Realtime Tier (Fastify 5 + ws)"]
    API1["API / WS Instance 1\n(Leader-locked demo simulator)"]
    API2["API / WS Instance 2\n(Horizontal scale — G1)"]
  end

  subgraph Data["Persistence & Async Tier"]
    PG[("PostgreSQL 16\nPrisma 6 (FOR UPDATE tx)")]
    RD[("Redis 7\nPub/Sub · Rate Limit · Locks")]
    BQ["BullMQ Workers\n(ai-commentary · ai-innings-summary)"]
  end

  AI["Gemini API\n(gemini-3.5-flash-lite)\n+ FallbackLLMProvider"]

  UI -- "HTTPS REST" --> API1
  UI -- "WSS /ws?matchId=demo&since=seq" --> API1
  UI -- "WSS" --> API2
  API1 --> PG
  API2 --> PG
  API1 <--> RD
  API2 <--> RD
  API1 --> BQ
  BQ --> PG
  BQ --> RD
  BQ --> AI
  API1 -- "Moderation & Ask Intent" --> AI
  API1 -- "VAPID Web Push" --> IDB
```

---

## Engineering Highlights

- **Monotonic `seq` Forever:** `Match.currentSeq` never resets—even when the always-live `demo` match loops into a new `currentCycle` (emitting `match_reset`). Every delivery inserts `Ball`, updates `Innings`, updates `PlayerInningsStats`, and increments `Match.currentSeq` inside **one PostgreSQL transaction with `FOR UPDATE` row locking**.
- **Zero-Gap Subscribe-Before-Replay (`ws`):** Reconnecting clients subscribe to Redis Pub/Sub and enter `REPLAYING` state *before* reading missed rows (`seq > since`) from PostgreSQL. Live arrivals buffer per socket, drain strictly after `replay_complete`, and deduplicate by `seq <= lastSentSeq`. Unexpected sequence gaps trigger automatic DB resync.
- **Cricket Scoring Integrity:** `WIDE` and `NO_BALL` deliveries never advance `legalBalls`, `ballInOver`, or `overs`. Over-start prediction locks execute atomically in the ball-commit path.
- **Single-Leader Simulator:** Redis lease `krikbuzz:lock:sim:{matchId}` prevents multiple API instances from emitting duplicate `demo` deliveries (verified across 2 running instances).
- **Non-Blocking AI Commentary:** Commentary generation and innings summaries run asynchronously in BullMQ workers—never blocking database commits or WebSocket broadcasts.
- **Zero-Hallucination AI Guardrails:** `POST /api/matches/:id/ask` uses Gemini strictly for **allowlisted intent classification**; answers are composed deterministically from PostgreSQL query results and refuse out-of-scope questions. Commentary and innings highlights pass every numeric token (including suffixed ordinals such as `"999th"`) through `guardrails.ts`.
- **Shared Multi-Instance Rate Limiting:** Fan chat enforces **5 messages / 10 seconds** via a shared Redis Lua sliding-window script (`429`) and screens abuse through AI moderation (`422`) before saving or broadcasting.
- **Server-Enforced RBAC:** Public signup always creates role `fan` (Argon2id password hashing + HS256 Bearer JWT). `POST /api/matches/:id/simulate` strictly enforces `admin` via server middleware.
- **World Live Cricket (Additive, Redis-Cached):** Fetches real international and domestic Men & Women matches across **Test, ODI, and T20** from **CricketData.org** (`GET /api/live-scores`) alongside the uninterrupted `demo` simulator. Uses a shared Redis cache (`900s` fresh TTL, `24h` stale fallback) and single-flight request deduplication to stay safely within the `100 hits/day` free tier across all visitors.
- **Clickable Real-Match Centres & Active Innings Ordering (Additive):** Every World Live Cricket card on `/` opens in the full Match Centre (`/matches/<id>`). `live-scores-sync.service.ts` lazily upserts clicked matches from the already-cached Redis `/v1/cricScore` snapshot into PostgreSQL (`isDemo: false`, zero extra API calls, `demo` untouched) so **Predict Over**, **Live Leaderboard**, **Live Fan Chat**, **Ask AI / Voice Ask**, **Enable Wicket Alerts**, and **Offline Scorecard** all work natively on real matches. For out-of-order `cricScore` responses, the sync selects the active chasing innings (`0 < overs < oversPerInnings`) in live limited-overs matches and the sole not-all-out innings (`wickets < 10`) in live Test matches so the hero scoreboard displays the team currently at the crease. Real matches show a `Match Summary & Innings` card and ground Ask AI answers in real score/status data + DB leaderboard while honestly refusing unavailable ball-by-ball player stats.

---

## UI & Design System

Built around the **"Ivory & Sapphire"** daylight broadcast theme—prioritizing rapid score readability on `375px` mobile screens and crisp editorial hierarchy on desktop:

- **Palette:** Porcelain canvas (`#F4F6FA`), pure white floating cards (`#FFFFFF`), Royal India Sapphire hero (`#0B2545` → `#123B70`), Electric Cobalt actions (`#1D63ED`), Saffron sixes (`#D97706`), Emerald fours (`#16A34A`), and Broadcast Crimson live indicators/wickets (`#DC2626`).
- **Typography (`next/font/google`):** `Plus Jakarta Sans` (UI & commentary), `Barlow Condensed` (scoreboard & hero display numerals), `JetBrains Mono` (`tabular-nums` overs, CRR, `SEQ #`—zero layout shift on 2-second ball updates).
- **Motion & 3D:** GSAP 3 (`Core`, `ScrollTrigger`, `quickTo`, `ticker`) managed via `@gsap/react` (`useGSAP({ scope })`), plus a lazy-loaded Three.js stadium trajectory scene capped at `dpr <= 2`, pooled particle buffers, resource disposal on unmount, `prefers-reduced-motion` SVG fallback, and zero animation blocking of live score text.
- **Responsive Layout & Resize Safety:** Mobile-first across `320px–1280px+` — single tabbed column on phones (`< 768px`), spacious 2-column layout on tablets/small laptops (`768px–1279px`), and full 3-column studio control room on desktop (`>= 1280px`, single DOM instance per panel). `MatchCentreClient` loads the latest 60 balls (`since = currentSeq - 60`) for immediate live parity, `WorldLiveScoresSection` enforces `min-w-0` / `overflow-hidden` truncation with a **Show top 6 / Show all** toggle, and `BallTrajectory3D` uses `renderer.setSize(w, h, false)` with CSS `width: 100%; height: 100%` to prevent circular `<canvas>` resize locking when transitioning between desktop and mobile viewports.

---

## Feature Status Matrix

| ID | Requirement | Status |
|---|---|---|
| **M1** | Auth (`signup` / `login`), Argon2id, Bearer JWT, server-enforced `fan` / `admin` | Complete |
| **M2** | Sequenced deliveries, legal-ball overs, run rate, transactional `FOR UPDATE` | Complete |
| **M3** | Native `ws` fan-out `< 1s`, subscribe-before-replay, dedup, gap recovery | Complete |
| **M4** | Next-over predictions (`0-5`/`6-10`/`11+`), atomic lock, `10`/`3`/`0` scoring, partial overs, leaderboard | Complete |
| **M5** | Realtime chat, shared Redis `5 msg / 10s` rate limit (`429`), AI moderation (`422`) | Complete |
| **M6a** | Non-blocking BullMQ 1-line AI commentary from structured ball data only | Complete |
| **M6b** | Grounded Ask the Match (intent-only LLM → allowlisted PG queries, zero hallucination, refusals) | Complete |
| **M7** | Mobile-first responsive UI, loading/empty/error states, keyboard & ARIA basics, GSAP 3 + Three.js | Complete |
| **G1** | Horizontal WebSocket scaling across 2 API instances via Redis Pub/Sub | Complete |
| **G2** | AI innings summary with exactly 3 grounded highlights when an innings ends | Complete |
| **Bonus 1** | Wicket Web Push notifications (VAPID, Service Worker, Redis dedup, `410` auto-prune) | Complete |
| **Bonus 2** | Installable PWA + IndexedDB offline scorecard clearly labeled *"Offline — Cached Scorecard (Not Live)"* | Complete |
| **Bonus 3** | Voice "Ask the Match" (Web Speech API + speech synthesis, typed fallback, same grounded API) | Complete |
| **Extension** | World Live Cricket (`GET /api/live-scores`): real Men & Women Test/ODI/T20 matches via CricketData.org, Redis-cached (`900s` TTL / `24h` stale), format/category/`Live only` filters, and Show top 6 / Show all toggle (runs alongside `demo`) | Complete |
| **Extension** | Clickable real-match centres (`/matches/<id>`): lazy PostgreSQL sync (`isDemo: false`), active innings ordering (limited-overs chase & live Test not-all-out), `Match Summary & Innings` card, grounded Ask AI (with honest refusal for player stats), plus live Chat, Predictions, Leaderboard, Voice Ask, Push Alerts & Offline Scorecard | Complete |

---

## Preserved External Contracts

Every required endpoint, method, payload, and WebSocket URL from the problem statement is preserved verbatim (full schema in [docs/API_SPEC.md](./docs/API_SPEC.md)):

| Method & Path | Request Body / Query | Response / Status |
|---|---|---|
| `GET /api/health` | — | `200 { "status": "ok" }` |
| `POST /api/auth/signup` | `{ email, password, name }` | `201 { token, user }` (always role `fan`) |
| `POST /api/auth/login` | `{ email, password }` | `200 { token, user }` (Bearer JWT) |
| `GET /api/matches` | — | `200 { matches: [...] }` |
| `GET /api/matches/:id/balls?since=<seq>` | `since` integer query param | `200 { balls: [...] }` strictly after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | query params | Replay (`replayed: true`), `replay_complete`, live (`type: "ball"`, increasing `seq`) |
| `POST /api/matches/:id/predictions` | `{ innings, over, bucket }` (`"0-5"` \| `"6-10"` \| `"11+"`) | `201` (Auth required; `409` duplicate/locked) |
| `GET /api/matches/:id/leaderboard` | — | `200 { matchId, cycle, leaderboard: [...] }` |
| `POST /api/matches/:id/chat` | `{ text }` | `201` (Auth required; `422` moderation block, `429` > 5 msgs / 10s) |
| `POST /api/matches/:id/ask` | `{ question }` | `200 { answer, grounded, refused, intent, sourceSeq }` |
| `POST /api/matches/:id/simulate` | `{ action, outcome?, intervalMs? }` | Strictly `admin` role (`401` unauth, `403` fan) |

#### Additive Endpoint (Non-Breaking Extension)

| Method & Path | Query Params | Response / Behavior |
|---|---|---|
| `GET /api/live-scores` | `format=ALL\|TEST\|ODI\|T20\|OTHER`, `category=ALL\|MEN\|WOMEN`, `liveOnly=true\|false` | `200 { enabled, provider, cached, stale, updatedAt, hitsUsedToday, hitsLimit, matches: [...] }` (gracefully returns `enabled: false` if `CRICKET_DATA_API_KEY` is unset) |
| `GET /api/matches/:id` (additive field) | — | Returns existing match payload plus `externalMatch?: LiveScoreMatchDto \| null` for real CricketData.org matches synced lazily via `ensureMatchSynced` (`demo` unchanged) |

---

## Monorepo Structure

```text
Krikbuzz/
├── apps/
│   ├── api/                  # Fastify 5, ws hub, Prisma schema/migrations/seed, BullMQ workers, AI providers
│   │   ├── prisma/           # schema.prisma, versioned migrations, idempotent seed.ts
│   │   └── src/
│   │       ├── ai/           # LLMProvider, GeminiLLMProvider, FallbackLLMProvider, guardrails.ts
│   │       ├── config/       # Zod-validated env.ts
│   │       ├── domain/       # cricket.ts & predictions.ts pure scoring engines
│   │       ├── lib/          # argon2id password, jose JWT, Redis lock, Lua rate limiter
│   │       ├── routes/       # Thin route handlers (auth, matches, live-scores, predictions, chat, ask, push, health)
│   │       ├── services/     # Business logic (scoring, simulator, replay, live-scores, moderation, ask, push, AI jobs)
│   │       ├── workers/      # BullMQ ai-commentary & ai-innings-summary processors
│   │       └── ws/           # Native ws hub (subscribe-before-replay, heartbeat, backpressure)
│   └── web/                  # Next.js 15 App Router, Ivory & Sapphire UI, PWA service worker, vercel.json
│       ├── public/           # manifest.json, sw.js, icons/
│       └── src/
│           ├── app/          # /, /matches/[id], /login, /admin, layout.tsx, globals.css
│           ├── components/   # scoreboard, feed, matches (WorldLiveScoresSection), predictions, leaderboard, chat, ask, pwa, visual, ui
│           ├── hooks/        # useMatchSocket, useMotion, useOfflineScore, usePush, useVoiceAsk
│           └── lib/          # api.ts, query-keys.ts, offline-score-db.ts, motion/, three/
├── packages/
│   └── contracts/            # Shared Zod schemas & TypeScript DTOs across api & web (incl. live-scores.ts)
├── tests/
│   ├── e2e/                  # Playwright smoke & responsive E2E suite (375x812 & 1280x720)
│   └── load/                 # 50-client, 2-instance Redis Pub/Sub WS latency & replay benchmark
├── infra/nginx.conf          # Reverse proxy config with persistent WebSocket upgrades
├── Dockerfile.api            # Production API/WS/BullMQ image (runs prisma migrate deploy on boot)
├── Dockerfile.web            # Production Next.js standalone image
├── docker-compose.yml        # Local PostgreSQL 16 + Redis 7
└── docker-compose.prod.yml   # Multi-instance G1 demo stack (api-1, api-2, web, nginx, pg, redis)
```

---

## Local Development Setup

### Prerequisites
- Node.js `>= 20` (tested on `v22.18.0`)
- `pnpm@10.0.0` (`npm install -g pnpm@10.0.0`)
- Docker Desktop (for local PostgreSQL 16 & Redis 7)

### Steps

```bash
# 1. Install workspace dependencies
pnpm install

# 2. Create local env files (never commit .env files)
cp .env.example .env
cp .env.example apps/api/.env

# 3. Start PostgreSQL 16 & Redis 7
pnpm docker:up

# 4. Push schema & seed match "demo" + dev accounts
pnpm db:push
pnpm db:seed

# 5. Start API (:4000, auto-starts demo simulator at ~2s/ball) and Web (:3000)
pnpm dev
```

Visit `http://localhost:3000` (landing) or `http://localhost:3000/matches/demo` (live match centre).

### Test Logins & RBAC
No real credentials or hardcoded secrets are committed to this repository.
- **Local development:** Configure `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (`admin`, unlocks `/admin` simulator controls) and `SEED_FAN_EMAIL` / `SEED_FAN_PASSWORD` (`fan`) in your local `.env` before running `pnpm db:seed`.
- **Production (Railway):** Stored in `krizbuzz-api → Variables` (`SEED_ADMIN_PASSWORD`, `SEED_FAN_PASSWORD`). Anyone can also create a new `fan` account via `/login` (public signup never grants `admin`).

---

## Environment Variables

All backend environment variables are validated at startup with Zod in [apps/api/src/config/env.ts](./apps/api/src/config/env.ts). See [.env.example](./.env.example) for the full template.

| Variable | Scope | Purpose |
|---|---|---|
| `NODE_ENV`, `PORT`, `HOST` | API | Runtime mode and bind address (`4000`, `0.0.0.0`) |
| `CORS_ORIGIN` | API | Comma-separated allowed web origins |
| `DATABASE_URL` | API | PostgreSQL 16 connection string |
| `REDIS_URL` | API | Redis 7 connection string (Pub/Sub, BullMQ, locks, rate limits) |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | API | HS256 signing secret (min 32 chars) and expiry (`24h`) |
| `AUTO_START_SIMULATOR`, `SIMULATOR_INTERVAL_MS` | API | Auto-start leader-locked `demo` simulator (`true`, `2000`) |
| `LLM_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL` | API | `gemini` (default `gemini-3.5-flash-lite`) or `fallback` |
| `MODERATION_FAIL_MODE` | API | Chat moderation outage behavior (`open` \| `closed`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | API | Optional Web Push keys (`npx web-push generate-vapid-keys`) |
| `CRICKET_DATA_API_KEY`, `CRICKET_DATA_CACHE_TTL_SEC` | API | Optional CricketData.org key (`100 hits/day` free plan) and Redis cache TTL (`900`s) |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL` | Web | Public backend REST origin and `ws://`/`wss://` endpoint |
| `SEED_ADMIN_*`, `SEED_FAN_*` | Seed | One-time idempotent seed accounts (never hardcoded) |

---

## Verification & Benchmark Results

All metrics below are from **actual executed runs** (full breakdown in [docs/TEST_REPORT.md](./docs/TEST_REPORT.md)):

| Suite | Command | Result |
|---|---|---|
| **Vitest (Contracts + Web + API)** | `pnpm test` | **57 / 57 passed** (`contracts` 4/4, `web` 4/4, `api` 49/49) |
| **50-Client, 2-Instance WS Load Test** | `pnpm test:load` | **1000 / 1000 delivered** · `0` missing · `0` duplicates · `0` order errors · `p50 = 4 ms` · **`p99 = 8 ms`** · 5× reconnect replay `0` errors *(localhost)* |
| **Playwright E2E (Live Prod, Chrome)** | `PW_CHANNEL=chrome PLAYWRIGHT_BASE_URL=https://krizbuzz-live.vercel.app pnpm test:e2e` | **10 / 10 passed in 30.9s** (`375×812` mobile & `1280×720` desktop: live WS, Ask AI refusal, login/admin RBAC, reduced-motion SVG fallback, PWA manifest & SW) |
| **Live Production WebSocket Replay** | `wss://krizbuzz-api-production.up.railway.app/ws?matchId=demo&since=56` | Verified `connected` → `seq 57 (replayed)` → `seq 58 (replayed)` → `replay_complete` → `seq 59 (live)` |
| **Live Production Grounded Ask AI** | `POST /api/matches/demo/ask` | In-scope returned `CURRENT_SCORE` with `sourceSeq`; out-of-scope (`"Who will win the match tomorrow?"`) returned `refused: true` |
| **World Live Cricket Unit Tests** | `pnpm --filter @krikbuzz/api test -- test/live-scores.test.ts` | **3 / 3 passed** (Men/Women & Test/ODI/T20/T20I classification, disabled fallback, filtering & caching) |
| **Live Production World Live Scores** | `GET /api/live-scores` | `200` with `25` real matches (`9` T20, `16` ODI, `23` Men, `2` Women); 2nd request confirmed `cached: true, stale: false, hitsUsedToday: 1, hitsLimit: 100` |
| **Live Multi-Viewport Responsiveness Audit** | Playwright Chrome across `320px`, `375px`, `768px`, `1024px`, `1280px` | **20 / 20 passed (`0px` horizontal overflow)** across `/`, `/matches/demo`, `/login`, and `/admin` |
| **Live Dynamic Resize Test** | Playwright Chrome `1280×800 → 412×968 → 320×640` | **PASS (`0px` overflow, zero clipping)**; verified `canvas.style.width === "100%"` (`306px` on `/` and `338px` on `/matches/demo` at `412px`, `214px` on `/` at `320px`) |
| **Real Match Sync & Innings Ordering Tests** | `pnpm --filter @krikbuzz/api exec vitest run test/real-match-sync.test.ts` | **4 / 4 passed** (overs-to-legal-balls conversion, `demo` untouched, live limited-overs chase ordering, live Test sole not-all-out innings ordering) |
| **Live Real Match Centre UI Verification** | Playwright Chrome (`verify-real-match-ui.mjs`, deploy `1f1bbfa4-2aed-4e1b-b524-d69949ad7d63` / `40b8178`) | **PASS (`MOBILE_OVERFLOW: 0`)**; verified clickable card `a[href="/matches/5a984dfc-39ac-4833-9d0b-5b080533c12e"]`, desktop & mobile hero displaying `AUS 233/4 (78.0 ov) vs NZ`, `Match Summary & Innings`, `Predict Over`, `Live Leaderboard`, and `Live Fan Chat` |

### Useful Scripts

```bash
pnpm typecheck          # TypeScript check across contracts, api, web
pnpm lint               # ESLint check
pnpm format:check       # Prettier check
pnpm build              # Build contracts, api, and Next.js web
pnpm test               # Run all Vitest suites
pnpm test:load          # 50-client, 2-instance Redis Pub/Sub WS benchmark
PW_CHANNEL=chrome pnpm test:e2e   # Run Playwright mobile + desktop E2E
```

---

## Production Deployment

### Option A — Live Cloud Stack (Vercel + Railway Free/Trial Tier)
- **Frontend (`apps/web` on Vercel):** Linked to GitHub `main` with [apps/web/vercel.json](./apps/web/vercel.json) (builds `@krikbuzz/contracts` then `@krikbuzz/web`). Configured with `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL`.
- **Backend + Data (Railway):** Single-node PostgreSQL, single-node Redis, and `krizbuzz-api` built via [Dockerfile.api](./Dockerfile.api) (`prisma migrate deploy` runs on boot). Healthcheck path `/api/health`, `CORS_ORIGIN=https://krizbuzz-live.vercel.app`, `AUTO_START_SIMULATOR=true`, `GEMINI_MODEL=gemini-3.5-flash-lite`.

### Option B — Multi-Instance Docker Stack (Demonstrates G1 Locally/Self-Hosted)
Runs `postgres:16-alpine`, `redis:7-alpine`, **`api-1` + `api-2`** (shared Redis Pub/Sub + single leader-locked simulator), `web`, and `nginx`:

```bash
cp .env.example .env   # set strong JWT_SECRET, POSTGRES_PASSWORD, GEMINI_API_KEY, VAPID_*
docker compose -f docker-compose.prod.yml up --build -d
docker compose -f docker-compose.prod.yml exec api-1 pnpm --filter @krikbuzz/api db:seed
```

---

## Evaluator Walkthrough Notes

1. **How does a reconnecting client avoid missing or duplicating balls?**
   The socket subscribes to Redis Pub/Sub and enters `REPLAYING` *before* querying PostgreSQL (`seq > since`). Live deliveries queue in a per-socket buffer, flush only after `replay_complete`, and drop any `seq <= lastSentSeq`. Unexpected gaps automatically trigger DB recovery.
2. **How do you prevent the AI from inventing cricket stats?**
   Ask the Match uses Gemini strictly for allowlisted intent classification (`CURRENT_SCORE`, `TOP_SCORER`, `TOP_BOWLER`, etc., or `OUT_OF_SCOPE`); PostgreSQL computes and formats every number. Commentary and G2 summaries pass every numeric token through `guardrails.ts` and fall back deterministically if an ungrounded figure appears.
3. **What breaks first at 100,000 concurrent fans?**
   Single-node WS fan-out (file descriptors, CPU, serialization) → scale to stateless WS gateways with pre-serialized frames + Redis Pub/Sub (or NATS/Kafka beyond 500k); followed by reconnect-storm DB replays → hot Redis replay ring buffers + exponential backoff with jitter + PgBouncer; repeated Ask queries → short TTL Redis cache keyed by `(matchId, currentSeq, questionHash)`; and leaderboard sorting → Redis `ZSET` updated once per completed over.

---

## Documentation Index

| Document | Contents |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Full system design, trade-offs, security & scaling analysis |
| [AGENTS.md](./AGENTS.md) | Fixed stack, preserved contracts, non-negotiable domain invariants |
| [docs/API_SPEC.md](./docs/API_SPEC.md) | Complete REST & WebSocket contract reference |
| [docs/DATA_MODEL.md](./docs/DATA_MODEL.md) | Prisma entities, constraints, indexes, Redis keyspace |
| [docs/MOTION_DESIGN.md](./docs/MOTION_DESIGN.md) | GSAP 3, `@gsap/react`, and lazy Three.js lifecycle & performance |
| [docs/AI_CONSTRAINTS.md](./docs/AI_CONSTRAINTS.md) | Provider abstraction, intent allowlist, numeric guardrails |
| [docs/TEST_REPORT.md](./docs/TEST_REPORT.md) | Detailed Vitest, Playwright, and 50-client load-test report |
| [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) | Build-time & runtime AI usage disclosure |
| [docs/EVALUATOR_CHECKLIST.md](./docs/EVALUATOR_CHECKLIST.md) | Submission checklist & walkthrough summary |

---

## AI Usage Log

- **Build-Time AI:** Architecture design, code implementation, UI exploration/mockups, verification scripts, and documentation were developed with AI coding assistance under the strict engineering rules in [AGENTS.md](./AGENTS.md), with every change verified against real PostgreSQL, Redis, compiled builds, Vitest, 50-client WS load testing, and live Playwright Chrome runs.
- **Runtime AI:** Powered by the Gemini API (`gemini-3.5-flash-lite` default, `2.5s` timeout) behind `LLMProvider` (`apps/api/src/ai/provider.ts`), bounded by deterministic pre-filters, allowlisted query intents, and numeric post-verification guardrails, with automatic offline/CI fallback to `FallbackLLMProvider`.
