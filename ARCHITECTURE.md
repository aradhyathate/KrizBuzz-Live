# Krikbuzz Live — Technical Architecture

> **Status:** Architecture Baseline (Pre-Implementation)
> **Track:** India AI Open — Full Stack Development
> **Approved Stack:** Next.js + TypeScript · Tailwind CSS + shadcn/ui · TanStack Query · GSAP 3 (Core, ScrollTrigger, quickTo, ticker) + `@gsap/react` + Three.js · Node.js + Fastify + TypeScript · Native WebSockets (`ws`) · PostgreSQL + Prisma · Redis + BullMQ · Gemini API (provider abstraction) · Vitest & Playwright

---

## 1. System Overview & Architectural Goals

Krikbuzz Live is a mobile-first, real-time cricket match centre engineered for three non-negotiable guarantees:

1. **Sub-second fan-out (M3):** Every delivery written to PostgreSQL reaches every connected WebSocket client for that match in `< 1s` (target P99 `< 250ms` for 50 concurrent clients on single/dual instances).
2. **Zero-gap reconnect replay (M3):** A client that drops offline reconnects with `?matchId=<id>&since=<lastSeq>` and deterministically receives every missed ball strictly in ascending `seq` order *before* transitioning seamlessly to live events—with zero duplicates and zero dropped deliveries.
3. **Strictly grounded, non-blocking AI (M6, G2):** Commentary, chat moderation, Q&A ("Ask the match"), and innings summaries run behind a provider abstraction over Gemini. Commentary and summaries execute asynchronously via BullMQ so LLM latency never blocks the live feed. Q&A and commentary cannot invent numbers outside stored database facts.

### Key Architectural Trade-Offs

| Decision | Chosen Approach | Trade-Off & Rationale |
|---|---|---|
| **WebSocket transport** | Native `ws` attached to Fastify HTTP server | Zero protocol overhead vs Socket.IO; directly matches `/ws?matchId=<id>&since=<seq>` contract; easier to benchmark and control per-socket replay buffers and backpressure. |
| **Ball sequencing** | Monotonic `Match.currentSeq` integer per match (`SELECT ... FOR UPDATE` / atomic increment inside PG transaction) | Single writer per match serializes writes cleanly (~100s–1000s TPS per match; cricket is ~0.33 TPS). Guarantees gapless, strictly increasing `seq` even across `demo` loop resets. |
| **Looping `demo` match** | Increment `Match.currentCycle` while keeping `seq` strictly increasing forever | Prevents `since=<seq>` breakage when the demo match restarts. Clients receive a `match_reset` event; scoreboard aggregates only `currentCycle`. |
| **Scorecard aggregation** | Materialized `Innings` + `PlayerInningsStats` updated in the *same* DB transaction as `Ball` | Eliminates expensive `SUM/COUNT` scans on every fan read and guarantees M2/M6b consistency to the exact ball. |
| **AI async vs sync** | Commentary & innings summary: **async (BullMQ)**. Chat moderation & Ask-the-match: **bounded sync** | Commentary must never block the live feed. Chat moderation must block abusive messages with HTTP `422` before broadcast. Ask must return `{ answer }` synchronously. |
| **WS horizontal scaling (G1)** | Redis Pub/Sub (`krikbuzz:match:{id}:events`) across 2+ stateless API/WS nodes | Allows multiple WS hub instances to fan out every ball, chat message, commentary update, and leaderboard change without sticky sessions. |
| **3D & animation layer** | Lazy-loaded Three.js 2.5D micro-canvas + GSAP 3 + `@gsap/react` synced on single `gsap.ticker` | Delivers rich live broadcast polish (controlled ballistic arc, celebratory bursts, pointer tilt) without delaying score DOM paint or failing mobile/reduced-motion accessibility. See [MOTION_DESIGN.md](./docs/MOTION_DESIGN.md). |
| **Client data & caching** | TanStack Query for HTTP server state + WS monotonic `seq` cache patching | Gives clean loading/empty/error states, deduplication, retries, and optimistic mutations while WS remains the single live-event stream. |
| **Mutations over HTTP, reads/events over WS** | REST endpoints for auth, predictions, chat, ask, simulate; WS strictly for fan-out/replay + ping | Simplifies auth, rate limiting, Zod validation, HTTP error semantics (`401/403/422/429`), and automated contract testing. |

---

## 2. High-Level Application Architecture

```mermaid
flowchart TB
  subgraph Client["Browser / Mobile PWA (apps/web)"]
    UI["Next.js App Router + Tailwind + shadcn/ui\n+ TanStack Query (Server State)"]
    Motion["GSAP 3 + @gsap/react (useGSAP)\n+ Three.js (2.5D micro-canvas)"]
    WSClient["Resilient WS Client (seq tracker, replay dedup, backoff)"]
    SW["Service Worker + IndexedDB (Offline Scorecard + Web Push)"]
    Voice["Web Speech API (Bonus: Voice Ask)"]
  end

  subgraph Edge["Reverse Proxy / Load Balancer"]
    LB["HTTP + WS Upgrade Proxy (/api/*, /ws)"]
  end

  subgraph Backend["API & Realtime Cluster (apps/api — 2+ instances for G1)"]
    API1["Fastify API + ws Hub #1"]
    API2["Fastify API + ws Hub #2"]
  end

  subgraph Workers["Background Worker Process (apps/api worker-main.ts)"]
    WSim["Match Simulator (Leader-locked, demo always live)"]
    WComm["AI Commentary Worker"]
    WSum["AI Innings Summary Worker"]
    WScore["Prediction Scoring Worker"]
    WPush["Web Push Worker (VAPID)"]
    WMaint["Demo Cycle Retention Worker"]
  end

  subgraph Data["State & Messaging"]
    PG[("PostgreSQL (Prisma)\nSource of Truth")]
    Redis[("Redis\nPub/Sub · Rate Limits · Locks · Hot Replay · BullMQ")]
  end

  subgraph External["External Services"]
    Gemini["Gemini API\n(via LLMProvider abstraction)"]
    PushSvc["Browser Push Services\n(FCM / Mozilla / Apple)"]
  end

  UI --> LB
  Motion --- UI
  Voice --> UI
  WSClient <-->|"WSS /ws?matchId=id&since=seq"| LB
  LB --> API1
  LB --> API2

  API1 <--> PG
  API2 <--> PG
  API1 <--> Redis
  API2 <--> Redis

  WSim --> PG
  WSim --> Redis
  Redis --> WComm
  Redis --> WSum
  Redis --> WScore
  Redis --> WPush
  Redis --> WMaint

  WComm --> PG
  WComm --> Redis
  WSum --> PG
  WSum --> Redis
  WScore --> PG
  WScore --> Redis
  WMaint --> PG

  API1 -->|"Sync: Chat Mod & Ask"| Gemini
  WComm -->|"Async: 1-line Commentary"| Gemini
  WSum -->|"Async: 3 Highlights"| Gemini
  WPush --> PushSvc
  PushSvc --> SW
```

---

## 3. Monorepo Directory Structure

Managed with `pnpm` workspaces so shared contracts, cricket rules, and Prisma types have a single source of truth.

```text
krikbuzz/
├── apps/
│   ├── web/                          # Next.js App Router + TypeScript frontend
│   │   ├── public/
│   │   │   ├── manifest.json         # PWA manifest (Bonus)
│   │   │   ├── sw.js                 # Service worker: offline scorecard + push events
│   │   │   └── icons/                # App & push notification icons
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── layout.tsx        # Root layout, theme, skip link, aria-live region
│   │   │   │   ├── globals.css       # Tailwind tokens + shadcn/ui variables
│   │   │   │   ├── page.tsx          # Redirect/match centre lobby (live demo featured)
│   │   │   │   ├── login/page.tsx    # Login / signup auth screen
│   │   │   │   ├── matches/[id]/page.tsx  # Live match centre (mobile-first tabs)
│   │   │   │   └── admin/page.tsx    # Admin simulator controls (role-gated)
│   │   │   ├── components/
│   │   │   │   ├── ui/               # shadcn/ui primitives
│   │   │   │   ├── scoreboard/       # ScoreHeader, BatterBowlerStrip, RunRatePill
│   │   │   │   ├── feed/             # BallFeed, BallCard, OverSeparator, CommentaryBadge
│   │   │   │   ├── predictions/      # PredictionCard, BucketSelector, LockCountdown
│   │   │   │   ├── leaderboard/      # LeaderboardTable, RankBadge
│   │   │   │   ├── chat/             # ChatPanel, ChatMessageList, ModerationAlert
│   │   │   │   ├── ask/              # AskMatchPanel, VoiceAskButton, GroundedAnswerCard
│   │   │   │   ├── summary/          # InningsSummaryCard (3 highlights)
│   │   │   │   ├── visual/           # Three.js StadiumHeroScene, BallTrajectory3D, Fallbacks
│   │   │   │   ├── pwa/              # OfflineBanner, PushToggle, InstallPrompt
│   │   │   │   ├── providers/        # QueryProvider (TanStack Query), AuthProvider
│   │   │   │   └── common/           # ConnectionBadge, EmptyState, ErrorBoundary, Skeletons
│   │   │   ├── hooks/
│   │   │   │   ├── useMatchSocket.ts # Reconnect, since=<seq>, replay dedup, heartbeat
│   │   │   │   ├── useMatchQueries.ts# TanStack Query hooks (matches, balls, leaderboard, chat)
│   │   │   │   ├── useMotion.ts      # @gsap/react helpers, ScrollTrigger, quickTo, reduced-motion
│   │   │   │   ├── useOfflineScore.ts# IndexedDB scorecard snapshot caching
│   │   │   │   ├── usePush.ts        # VAPID subscribe/unsubscribe
│   │   │   │   └── useVoiceAsk.ts    # Web Speech API hook + fallback
│   │   │   ├── lib/
│   │   │   │   ├── api.ts            # Typed fetch wrapper + Bearer token + error parser
│   │   │   │   ├── query-keys.ts     # Centralized TanStack Query key factory
│   │   │   │   ├── auth-store.ts     # Token & user session state
│   │   │   │   ├── match-store.ts    # Client live store (scorecard, balls Map<seq>, replay flag)
│   │   │   │   ├── motion/           # gsap-registry.ts (single ticker, plugins, presets)
│   │   │   │   └── three/            # trajectory-math.ts, scene-config.ts, dispose.ts
│   │   │   └── middleware.ts         # Lightweight route protection hints (server enforces)
│   │   ├── next.config.ts
│   │   ├── tailwind.config.ts
│   │   └── package.json
│   └── api/                          # Fastify + ws + BullMQ backend
│       ├── src/
│       │   ├── server.ts             # Fastify + ws hub entrypoint (stateless, scalable)
│       │   ├── worker-main.ts        # BullMQ worker + leader-locked simulator entrypoint
│       │   ├── app.ts                # Fastify builder (testable via app.inject)
│       │   ├── config/
│       │   │   └── env.ts            # Zod-validated env vars (fail fast on boot)
│       │   ├── plugins/
│       │   │   ├── auth.ts           # JWT verification, requireAuth, requireRole
│       │   │   ├── cors.ts           # Strict CORS configuration
│       │   │   ├── redis.ts          # Redis client (commands, pub, sub connections)
│       │   │   └── error-handler.ts  # Uniform error JSON + status codes
│       │   ├── routes/
│       │   │   ├── health.ts         # GET /api/health
│       │   │   ├── auth.ts           # POST signup/login, GET me
│       │   │   ├── matches.ts        # GET matches, match detail, balls?since=, summaries
│       │   │   ├── predictions.ts    # POST predictions, GET predictions/me
│       │   │   ├── leaderboard.ts    # GET leaderboard
│       │   │   ├── chat.ts           # POST chat (rate limit + mod), GET chat
│       │   │   ├── ask.ts            # POST ask (grounded RAG + numeric guardrail)
│       │   │   ├── simulate.ts       # POST simulate (ADMIN only)
│       │   │   └── push.ts           # VAPID key, subscribe, unsubscribe (Bonus)
│       │   ├── ws/
│       │   │   ├── hub.ts            # Per-match client registry, Redis sub bridge, fan-out
│       │   │   ├── connection.ts     # Handshake parser, replay-before-live queue, heartbeat
│       │   │   └── protocol.ts       # Serialization helpers & backpressure guard
│       │   ├── services/
│       │   │   ├── auth.service.ts
│       │   │   ├── ball-engine.service.ts  # Transactional delivery commit & stats update
│       │   │   ├── replay.service.ts       # Redis hot buffer + PG fallback range queries
│       │   │   ├── prediction.service.ts   # Locking, uniqueness, idempotent scoring
│       │   │   ├── leaderboard.service.ts  # Read-through Redis ZSET + PG fallback
│       │   │   ├── chat.service.ts         # Lua sliding-window RL + moderation + broadcast
│       │   │   ├── ask.service.ts          # Intent router + SQL fact pack + verifier
│       │   │   ├── moderation.service.ts   # Deterministic pre-filter + LLM moderation
│       │   │   ├── simulator.service.ts    # Deterministic looping cricket engine (`demo`)
│       │   │   └── push.service.ts         # web-push delivery + stale endpoint pruning
│       │   ├── ai/
│       │   │   ├── provider.ts       # LLMProvider interface (commentary, moderate, ask, summary)
│       │   │   ├── gemini.provider.ts# Gemini API implementation w/ timeouts & JSON schema
│       │   │   ├── fallback.provider.ts # Deterministic template fallback (zero outage/tests)
│       │   │   ├── prompts.ts        # Strict grounded system prompts
│       │   │   └── guardrails.ts     # Numeric grounding validator & refusal checks
│       │   ├── queues/
│       │   │   ├── queues.ts         # BullMQ queue definitions & default retry options
│       │   │   └── publisher.ts      # Outbox/Redis pub helper
│       │   └── workers/
│       │       ├── simulator.worker.ts
│       │       ├── commentary.worker.ts
│       │       ├── summary.worker.ts
│       │       ├── scoring.worker.ts
│       │       ├── push.worker.ts
│       │       └── maintenance.worker.ts
│       └── package.json
├── packages/
│   ├── db/                           # Shared Prisma schema, migrations & seed
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   ├── migrations/
│   │   │   └── seed.ts               # Seeds demo match, squads, admin & fan accounts
│   │   ├── src/index.ts              # Singleton PrismaClient export
│   │   └── package.json
│   └── shared/                       # Isomorphic domain logic, types & Zod contracts
│       ├── src/
│       │   ├── contracts/            # Request/response Zod schemas + WS message unions
│       │   ├── cricket/              # Legal ball math, overs format, run rate, strike swap
│       │   ├── predictions/          # Bucket classification & 10/3/0 scoring rules
│       │   ├── errors.ts             # Canonical error codes
│       │   └── index.ts
│       └── package.json
├── tests/
│   ├── e2e/                          # Playwright E2E (mobile/desktop, reconnect, a11y)
│   └── load/                         # 50-client WS latency & replay benchmark
├── docs/
│   ├── API_SPEC.md
│   ├── DATA_MODEL.md
│   ├── IMPLEMENTATION_PLAN.md
│   └── MOTION_DESIGN.md
├── docker-compose.yml                # PG + Redis + 2x API/WS (G1) + Worker + Web
├── .env.example                      # Documented keys (zero real secrets)
├── ARCHITECTURE.md
├── AGENTS.md
├── pnpm-workspace.yaml
└── package.json
```

---

## 4. Core Technical Flows

### 4.1 Authentication & Role Enforcement (M1)
- Passwords hashed with `argon2` (`argon2id`) or `bcryptjs` (cost ≥ 12) — never stored or logged in plaintext.
- `POST /api/auth/signup` always creates role `FAN` (ignores any client-supplied `role` field to prevent privilege escalation). `ADMIN` accounts are created exclusively via seed script / controlled CLI.
- Signed JWT (`HS256` with ≥ 256-bit `JWT_SECRET` from env, short-to-medium TTL e.g. `24h`, issuer/audience claims validated).
- Server-side Fastify preHandlers `requireAuth` and `requireRole('ADMIN')` enforce permissions on every protected route. Specifically, `POST /api/matches/:id/simulate` requires a valid `ADMIN` Bearer token (`401` if unauthenticated, `403` if `FAN`).
- WebSocket `/ws` supports unauthenticated read-only viewing of public live match state (so incognito users and the 50-client load test connect immediately), while optionally accepting `?token=<jwt>` or `Sec-WebSocket-Protocol` token metadata for authenticated user context without leaking JWTs in logs.

### 4.2 Ball Sequencing, Cricket Scoring & Demo Looping (M2)
- Every delivery executes inside **one PostgreSQL transaction** locking the `Match` row (`SELECT ... FOR UPDATE`):
  1. Increment `Match.currentSeq` by `1`. `seq` is strictly increasing for the lifetime of `matchId` (never resets on `demo` cycle rollover).
  2. Apply pure cricket rules from `packages/shared/src/cricket`:
     - **Legal deliveries** (`extraType` in `NONE`, `BYE`, `LEG_BYE`): increment `Innings.legalBalls` and `ballInOver` (`1..6`).
     - **Illegal deliveries** (`WIDE`, `NO_BALL`): do **not** increment `legalBalls` or `overs`. `runsExtras` includes the penalty run (`+1`) plus any runs run/scored off the ball (`runsBat` allowed on `NO_BALL`, `0` on `WIDE`).
     - **Overs display**: `Math.floor(legalBalls / 6) + "." + (legalBalls % 6)`. After 6th legal ball of over `1`, `legalBalls = 6` → `"1.0"` and `Match.currentOver` advances to `2`.
     - **Run rate**: `legalBalls > 0 ? round((runs / (legalBalls / 6)), 2) : 0`.
     - **Strike rotation**: swap striker/non-striker on odd runs (`runsBat + runsExtras` excluding extra penalty on wide/no-ball, or specifically odd completed runs) and again at end of each completed over.
     - **Wickets**: increment `Innings.wickets`, mark `dismissedPlayerId` out (note: bowler credited for `BOWLED`, `CAUGHT`, `LBW`, `STUMPED`, `HIT_WICKET`; **not** for `RUN_OUT`).
  3. Insert `Ball` row with `(matchId, cycle, seq, ...)` and `commentaryStatus = 'PENDING'`.
  4. Upsert `Innings` and `PlayerInningsStats` (batter + bowler) in the same transaction.
  5. Lock predictions for the newly started over if `ball` is the first delivery of `over N`.
  6. Detect over completion (`isLegal && ballInOver === 6`) → flag prediction scoring job for `(matchId, cycle, inningsNumber, overNumber)`.
  7. Detect innings completion (`wickets === 10 || legalBalls === oversPerInnings * 6 || (inningsNumber === 2 && runs > targetRuns - 1)`) → mark `Innings.status = 'COMPLETED'`, transition `Match.status` to `INNINGS_BREAK` or `COMPLETED`, enqueue G2 AI innings summary job.
  8. Commit transaction → write ball to Redis hot buffer (`ZADD`), update cached scorecard snapshot, publish JSON event to `krikbuzz:match:{matchId}:events`, enqueue BullMQ jobs (`ai-commentary`, and conditionally `prediction-scoring`, `ai-innings-summary`, `push-notifications`).
- **Demo match looping:** When `demo` reaches `COMPLETED`, after a short pause (e.g., 10s so clients see the summary & final score), the simulator increments `Match.currentCycle` by `1`, resets `Innings`/`PlayerInningsStats` for the new cycle, keeps `Match.currentSeq` monotonically increasing, and emits `{ type: "match_reset", matchId: "demo", newCycle, startSeq, scorecard }`. Any client checking `seq` still sees strictly increasing integers forever.

### 4.3 WebSocket Fan-Out, Reconnection & Replay (M3, G1)

**How a reconnecting fan gets every missed ball (walkthrough answer):**

```mermaid
sequenceDiagram
  participant C as Client (lastSeq = 12)
  participant WS as WS Hub Instance #2
  participant Redis as Redis Pub/Sub & Hot Buffer
  participant PG as PostgreSQL

  Note over WS: Subscribe to match channel FIRST<br/>and start per-socket liveBuffer[]
  C->>WS: Upgrade /ws?matchId=demo&since=12
  WS->>C: { type: "connected", latestSeq: 15, replayingFrom: 13 }
  WS->>Redis: ZRANGEBYSCORE recent_balls (12, +inf)
  alt Hot buffer covers seq 13
    Redis-->>WS: balls [13, 14, 15]
  else Cache miss or gap detected
    WS->>PG: SELECT * FROM Ball WHERE matchId='demo' AND seq > 12 ORDER BY seq ASC
    PG-->>WS: balls [13, 14, 15]
  end
  Note over Redis,WS: Meanwhile live ball 16 arrives via Pub/Sub -> queued in liveBuffer[]
  WS->>C: { type: "ball", seq: 13, replayed: true, ... }
  WS->>C: { type: "ball", seq: 14, replayed: true, ... }
  WS->>C: { type: "ball", seq: 15, replayed: true, ... }
  WS->>C: { type: "replay_complete", lastReplayedSeq: 15 }
  Note over WS: Drain liveBuffer[] filtering seq > lastSentSeq (15)
  WS->>C: { type: "ball", seq: 16, replayed: false, ... }
  Note over WS: Switch socket state from REPLAYING -> LIVE
```

**Invariants enforced on every socket:**
- **Subscribe-before-query:** Live pub/sub events arriving during the DB/Redis replay query are held in a per-socket bounded queue (`liveBuffer`, cap 500 msgs) so zero balls fall in the gap between query snapshot and live subscription.
- **Strictly monotonic `lastSentSeq`:** Both replay drain and live forwarding drop any ball where `ball.seq <= socket.lastSentSeq` (idempotent deduplication).
- **Ordered delivery:** Replay finishes completely (`replay_complete`) before live balls flush.
- **Backpressure:** Before `socket.send()`, inspect `socket.bufferedAmount`. If a slow client exceeds `1 MiB`, close with code `1013` (Try Again Later); its client reconnects cleanly with `?since=<lastAckedSeq>`.
- **Heartbeat:** Server pings every `15s`; terminates sockets unresponsive for `30s`.
- **Client reconnect:** Exponential backoff (`500ms → 1s → 2s → 4s → max 10s`) plus ±25% random jitter to avoid thundering herds after a deploy.
- **Cross-instance scaling (G1):** Every `apps/api` instance subscribes to `krikbuzz:match:*:events` (or active match channels on demand with ref-counting). Ball commit happens once in DB; Redis Pub/Sub fans it to both Instance #1 and Instance #2 simultaneously, each serving its own connected sockets.

### 4.4 Redis Pub/Sub & Background Jobs (G1, G2, M4, M6, Bonus)

| Queue / Channel | Type | Concurrency | Idempotency Key / Job ID | Failure Strategy |
|---|---|---|---|---|
| `krikbuzz:match:{id}:events` | Redis Pub/Sub | Push fan-out | Event carries `seq` or `eventId` | Clients recover via WS reconnect replay (`since=<seq>`) |
| `match-simulator` | BullMQ repeatable / delayed | 1 (leader lock `krikbuzz:lock:sim:{id}`) | `sim:{matchId}:{slot}` | Auto-resumes from `SimulatorState` + DB `currentSeq` |
| `ai-commentary` | BullMQ | 5 | `commentary:{matchId}:{seq}` | 3 retries (exp backoff 1s/3s/9s) → deterministic fallback line |
| `ai-innings-summary` | BullMQ | 2 | `summary:{matchId}:{cycle}:{innings}` | 3 retries → deterministic stats-based 3-bullet summary |
| `prediction-scoring` | BullMQ | 4 | `score:{matchId}:{cycle}:{innings}:{over}` | DB transaction guards `status != 'SCORED'`; safe to replay |
| `push-notifications` | BullMQ | 10 | `push:wicket:{matchId}:{seq}` | Retry 2x on 5xx; delete subscription on HTTP `404`/`410` |
| `maintenance` | BullMQ cron | 1 | `prune:{matchId}:{hour}` | Deletes `demo` balls older than last 2 completed cycles |

### 4.5 Predictions & Leaderboard (M4)
- **Buckets:** `"0-5"` (index 0), `"6-10"` (index 1), `"11+"` (index 2).
- **Eligibility:** Fans predict for `over` where `innings === match.currentInnings` AND `over > currentActiveOver` (or `over === 1` before ball 1 is bowled). Once the first delivery of `over` is recorded (transactionally), any new prediction for that `over` returns `409 Conflict` (`PREDICTION_LOCKED`).
- **One prediction per fan per over:** Enforced by PostgreSQL `UNIQUE (matchId, cycle, inningsNumber, over, userId)` — race conditions return `409 Conflict` (`DUPLICATE_PREDICTION`).
- **Scoring formula** (executed once after over completes via BullMQ + DB transaction):
  - `actualRuns` = sum of `Ball.runsTotal` for that `(matchId, cycle, inningsNumber, over)`.
  - Map `actualRuns` to `actualBucket` (`0..5 → 0`, `6..10 → 1`, `11+ → 2`).
  - `|predictedIdx - actualIdx| === 0` → **10 points** (`exactHits + 1`).
  - `|predictedIdx - actualIdx| === 1` → **3 points** (`adjacentHits + 1`).
  - `|predictedIdx - actualIdx| === 2` → **0 points**.
- **Leaderboard ranking:** `ORDER BY totalPoints DESC, exactHits DESC, adjacentHits DESC, updatedAt ASC` (top 50 returned). Cached in Redis ZSET / snapshot and invalidated on every `prediction_scored` event, which also broadcasts a `leaderboard` WS message.

### 4.6 Realtime Chat & AI Moderation (M5)
- **Rate limit (first, cheap):** Redis atomic Lua script implementing a sliding window of **5 messages per 10,000 ms** per `(matchId, userId)`. On excess → `HTTP 429 Too Many Requests` with `Retry-After` header.
- **Validation:** Trimmed non-empty string, `1..500` chars, control chars stripped.
- **Moderation pipeline (synchronous before publish):**
  1. Fast deterministic pre-filter (normalized profanity/slur/spam/phishing patterns) — catches obvious abuse in `< 1ms` with zero LLM cost.
  2. LLM moderation via `LLMProvider.moderateChat(text)` with strict `2.5s` timeout returning structured JSON `{ allowed: boolean, category, confidence, reason }`.
  3. On block → insert redacted `ModerationLog` row and return **`HTTP 422 Unprocessable Entity`** (`{ error: "MESSAGE_BLOCKED", reason: "..." }`). Message is **never** saved to `ChatMessage` and **never** broadcast.
  4. On Gemini timeout/outage → fail-open *only* if deterministic pre-filter passed, flagging `provider: "FALLBACK_ALLOW"` and logging warning metric (prevents chat outage while keeping abuse blocked). Configurable via `MODERATION_FAIL_MODE=open|closed`.
- **Broadcast:** Save `ChatMessage` in PG → publish to `krikbuzz:match:{id}:events` as `type: "chat"` → all connected clients on all WS instances render instantly.

### 4.7 Grounded AI Architecture (M6, G2)

**How we stop the AI from inventing stats (walkthrough answer):**

```mermaid
flowchart LR
  Q["User Question\n(POST /api/matches/:id/ask)"] --> Scope["1. Scope & Intent Classifier\n(in-match cricket vs off-topic/future)"]
  Scope -->|Out of scope| Refuse["Deterministic Refusal\n(no LLM call, refused: true)"]
  Scope -->|In scope| Facts["2. Deterministic SQL Fact Builder\n(Innings, PlayerInningsStats, recent Balls,\nInningsSummary, Predictions count)"]
  Facts --> Prompt["3. Constrained Gemini Call\n(Temp 0.0, JSON schema, context-only rules)"]
  Prompt --> Guard["4. Post-Generation Numeric Verifier\n(Every integer/decimal in answer must exist\nin Fact Pack numbers or allowed constants)"]
  Guard -->|Unverified number detected| SafeFallback["Safe Deterministic Answer\nfrom SQL template / refusal"]
  Guard -->|Verified| Out["Return { answer }\n+ log AiInteractionLog"]
```

- **M6(a) Ball commentary:** Input is strictly the structured JSON of the single ball (`eventCode`, `runsTotal`, `extraType`, `isWicket`, `wicketType`, `batterName`, `bowlerName`, `overLabel`, `scoreAfterBall`). Prompt forbids referencing external players, history, crowd chants, weather, or unprovided stats. Post-check enforces single line (≤ 180 chars) and strips markdown. Output updates `Ball.commentaryText` asynchronously and emits `type: "commentary"` on WS.
- **M6(b) Ask the match:**
  - Zero hallucination by design: the model never has open-world tools or memory authority.
  - Queries canonical PostgreSQL tables (`Innings`, `PlayerInningsStats`, `Ball`, `Match`) to build a compact, typed **Fact Pack** containing exact numbers (`runs`, `ballsFaced`, `fours`, `sixes`, `wickets`, `economy`, `runRate`, `overByOverTotals`, `partnership`, etc.).
  - **Numeric Verifier (`guardrails.ts`):** Regex-extracts every numeric token from the draft LLM answer and verifies each appears in the serialized Fact Pack (or whitelisted small ordinals like `1st`/`2nd` innings). Any ungrounded number triggers a safe deterministic answer built directly from the Fact Pack or an explicit refusal (`"I can only answer using the stored match data..."`).
  - **Provider abstraction (`LLMProvider`):** Gemini is the default (`gemini-2.5-flash` via env `GEMINI_MODEL`). Swap to Groq/OpenRouter/Mock by changing `LLM_PROVIDER` without touching business logic.
- **G2 Innings summary:** Triggered once when `Innings.status` flips to `COMPLETED`. Uses exact innings totals, top batters, top bowlers, turning-point over (max runs/wickets), and boundary counts to generate a summary + **exactly 3 highlights**, verified by the same numeric guardrail.

### 4.8 Simulator Design (`demo` match)
- Controlled by `SimulatorState` table and leader-locked by Redis (`krikbuzz:lock:sim:demo`, TTL 10s, renewed every 3s) so scaling to 2+ backend/worker instances never produces duplicate deliveries.
- **Weighted realistic T20 distribution:** dot ~34%, single ~36%, double ~8%, triple ~1%, four ~11%, six ~5%, wicket ~5% (extras: wide ~3%, no-ball ~1.5%, bye/leg-bye ~1.5%). Optional scripted high-drama overs ensure frequent fours, sixes, wickets, and over transitions during evaluation!
- **Cadence:** Default `2500ms` (strictly faster than the required `"at least one ball every 3 seconds"`). Configurable via admin endpoint `POST /api/matches/:id/simulate`.
- **Admin endpoint (`POST /api/matches/:id/simulate`):** Supports actions: `step` (emit 1 deterministic/random ball immediately), `start`, `pause`, `reset` (new cycle), `complete_over` (fast-forward test helper), and `complete_innings` (G2 trigger helper). Strictly `ADMIN`-only.

### 4.9 Frontend Architecture (`apps/web`)
- **Mobile-first responsive layout:** Single-column tabbed match centre on `< 768px` (Feed · Predict · Chat · Ask) with sticky compact scoreboard header; 2-column / 3-column live broadcast layout on tablet/desktop.
- **TanStack Query + WebSocket Synchronization:**
  - **TanStack Query** (`QueryProvider` + centralized `query-keys.ts`) owns HTTP server state: match list, match detail hydration, initial chat history, personal predictions, leaderboard, innings summaries, and mutations (`login`, `signup`, `submitPrediction`, `sendChat`, `askMatch`, `simulate`).
  - **Monotonic merge rule:** Incoming WS events patch Query caches directly via `queryClient.setQueryData` (or update `match-store.ts` `Map<seq, Ball>`), strictly guarding `incoming.seq > current.seq` so a delayed background HTTP refetch never regresses a newer live score.
  - Refetch-on-window-focus is disabled for live WS-driven feeds (WS handles catch-up via `?since=<seq>`), keeping API load minimal while retaining clean loading/empty/error states and automatic retry backoff for HTTP mutations/queries.
- **Animation & Physics Layer (GSAP 3 + `@gsap/react` + Three.js):**
  - Full specification lives in [docs/MOTION_DESIGN.md](./docs/MOTION_DESIGN.md).
  - **Centralized single-ticker sync:** `gsap-registry.ts` registers `ScrollTrigger` and `useGSAP` once, drives Three.js rendering exclusively on `gsap.ticker`, and pauses when `document.hidden` or off-screen.
  - **`@gsap/react` (`useGSAP`) lifecycle:** All animations are scoped to component refs with `contextSafe` event handlers—ensuring automatic cleanup and zero memory leaks across React StrictMode and Next.js App Router navigations.
  - **Controlled Three.js 2.5D micro-canvas (`next/dynamic`, `ssr: false`):** Low-poly pitch plane + deterministic parabolic trajectory arcs, pre-allocated particle pool (`<= 60` desktop / `<= 24` mobile), `dpr <= 2`, explicit disposal, and `webglcontextlost` → `<PitchFallbackSVG />` fallback.
  - **Replay coalescing & reduced motion:** `replayed: true` messages suppress celebratory bursts/arcs; `prefers-reduced-motion: reduce` switches cleanly via `gsap.matchMedia()` to instant DOM transitions and static SVG.
- **M7 Product Quality:** Skeleton loaders on initial fetch, clear empty states (no chat yet, no predictions yet, waiting for first ball), actionable error banners with retry, visible WS connection state (`LIVE` / `REPLAYING` / `OFFLINE`), keyboard focus rings, tab navigation (`role="tablist"`), and polite `aria-live` announcements for score/wicket updates.
- **Bonus Features:**
  1. **Offline PWA Scorecard:** `manifest.json` + `sw.js` caches app shell + latest scorecard JSON in IndexedDB. Opening offline displays the last synced score with an offline indicator and auto-syncs on reconnect.
  2. **Push Notifications for Wickets:** Service Worker handles `push` events sent from BullMQ `push-notifications` worker via `web-push` (VAPID). Clicking a notification focuses `/matches/demo`.
  3. **Voice "Ask the match":** `useVoiceAsk` wraps browser Web Speech API (`SpeechRecognition`) with live transcript preview, stop/send controls, and graceful text-only fallback on unsupported browsers.

---

## 5. Risks & Mitigations (Concurrency, Security, Reliability, Scaling)

| Category | Risk | Impact | Mitigation |
|---|---|---|---|
| **Concurrency** | Duplicate `seq` under parallel ball writes | Breaks replay & ordering | Serialize writes per match with PG row-level lock (`SELECT ... FOR UPDATE`) + `UNIQUE(matchId, seq)`. |
| **Concurrency** | Double prediction submission race | Violates M4 | Enforce `UNIQUE(matchId, cycle, inningsNumber, over, userId)` in DB; return `409 Conflict`. |
| **Concurrency** | Prediction submitted right as over starts | Unfair prediction after seeing ball 1 | Check lock state inside transaction against authoritative `Match.currentOver` / existing ball in that over. |
| **Concurrency** | 2 simulator loops running on 2 instances (G1) | Duplicate balls every 1.5s | Redis lease lock `krikbuzz:lock:sim:{matchId}` + single BullMQ repeatable jobId. |
| **Concurrency** | Double-scoring an over on worker retry | Double leaderboard points | DB check `status = 'SCORED'` inside transaction before updating `LeaderboardEntry`. |
| **Security** | Role spoofing during signup (`role: "ADMIN"`) | Privilege escalation to simulator | Ignore `role` in signup schema; hardcode `FAN`; seed admin server-side. |
| **Security** | Prompt injection in chat or Ask | AI leaks prompt, fakes stats, approves abuse | Delimited data-only prompts, numeric verifier guardrail, deterministic pre-filter, strict JSON output parsing. |
| **Security** | XSS in fan chat / AI commentary | Script execution on all fans' screens | React auto-escaping, never use `dangerouslySetInnerHTML`, strict CSP header. |
| **Security** | Secrets committed to git | Credential leak | Zod env validation, `.env.example` only, `.gitignore` `.env*`, pre-commit check note in `AGENTS.md`. |
| **Reliability** | Redis outage / blip right after PG commit | Missed live pub/sub event | Clients detect gap or reconnect with `since=<seq>` and replay directly from PG; optional lightweight `OutboxEvent` reconciler. |
| **Reliability** | Gemini quota exhaustion or timeout | Slow chat/feed/blank commentary | Async BullMQ for commentary/summary; strict `2.5s–5s` timeouts; deterministic fallback provider guarantees uninterrupted live feed. |
| **Reliability** | Three.js WebGL crash on low-end phones | Blank hero card / lag | `webglcontextlost` handler + SVG fallback, lazy chunk, `dpr <= 2`, pause when hidden. |
| **Scaling** | Slow WS consumer blocks broadcast loop | Fan-out > 1s | Check `ws.bufferedAmount`, terminate slow sockets (`1013`), let client replay missed balls on reconnect. |
| **Scaling** | `demo` DB grows unbounded forever | Slow replay & disk exhaustion | Periodic `maintenance` worker prunes completed cycles older than retention window while preserving `Match.currentSeq`. |

---

## 6. What Breaks First at 100,000 Fans? (Walkthrough Answer)

At **100,000 concurrent fans** on one match, bottlenecks break in roughly this order:

1. **First to break — Single-node WebSocket hub & OS resources (memory, file descriptors, event-loop fan-out):**
   One Node.js process serializing & calling `socket.send()` 100,000 times per ball risks GC pauses, CPU saturation, `EMFILE` fd limits, and tail latency > 1s.
   *Fix:* Run **10–20 horizontally scaled stateless WS gateway nodes** behind an L4/L7 load balancer, pre-serialize each JSON frame **once per event** (shared `Buffer`), and fan out via Redis Pub/Sub (or NATS/Kafka at >500k).
2. **Second to break — Thundering-herd reconnect replay hitting PostgreSQL:**
   If a deploy or blip disconnects 50,000 fans simultaneously and all send `?since=<seq>` to PG at once, PG connection pools saturate instantly.
   *Fix:* Serve hot replays from **Redis Sorted Set / Edge CDN cache** (`since` bucketed queries), enforce exponential backoff with jitter on clients, and cap concurrent DB replay queries with a semaphore + PgBouncer.
3. **Third to break — Synchronous HTTP write paths & LLM rate limits:**
   100k fans sending chat + Ask requests will instantly exhaust Gemini QPM/TPM quotas and DB write locks.
   *Fix:* Dedicated rate-limit tiering, semantic/exact **Redis cache for popular "Ask the match" questions** (keyed by `(matchId, currentSeq, normalizedQuestion)`), read replicas for `GET /matches`, `GET /balls`, `GET /leaderboard`, and batching/sampling chat rooms (sharded rooms) at mega-scale.
4. **Fourth to break — Leaderboard writes & unindexed hot rows:**
   Frequent full-table sorts on `LeaderboardEntry` would stall PG.
   *Fix:* Maintain live top-50 leaderboard in Redis ZSET updated once per completed over (every ~3.5 mins), not on every read.

---

## 7. Performance & Deployment Strategy

### 7.1 Performance Targets
- **WS fan-out latency:** `< 1s` required (`P99 < 250ms` target across 50 concurrent clients on 2 instances).
- **Ball commit transaction:** `< 20ms` P95 inside PostgreSQL (`SELECT ... FOR UPDATE` + single-row upserts).
- **HTTP reads:** Cached `GET /matches`, `GET /matches/:id`, `GET /leaderboard` `< 50ms` P95 via Redis snapshot/ZSET.
- **Frontend:** Mobile-first `375px` layout, `tabular-nums` zero-CLS scoreboard, lazy Three.js dynamic chunk, single `gsap.ticker`, `dpr <= 2`, composite-only animations (see [docs/MOTION_DESIGN.md](./docs/MOTION_DESIGN.md)).

### 7.2 Deployment Topology
- **Local & G1 Proof (`docker-compose.yml`):** `postgres:16`, `redis:7`, `api-1`, `api-2` (proving Redis Pub/Sub cross-instance WS fan-out), `worker` (`worker-main.ts` with leader-locked simulator), and `web` (Next.js production build) behind a single reverse proxy exposing `/api/*` and `/ws`.
- **Production Topology:**
  - `apps/web`: Next.js deployed with HTTPS/CDN (incognito-accessible public URL).
  - `apps/api` (2+ stateless containers behind WSS-capable load balancer, no sticky sessions required).
  - `worker` (dedicated container running BullMQ queues + leader-locked `demo` simulator).
  - Managed PostgreSQL 16 (connection pooling / PgBouncer, automated backups) + Managed Redis 7 (Pub/Sub, BullMQ, rate limits, locks).
- **Operational Readiness:**
  - Startup Zod env validation (`apps/api/src/config/env.ts`) fails fast on missing secrets.
  - Separate liveness (`GET /api/health` → `{ "status": "ok" }`) and readiness (`GET /api/health/ready` → checks PG + Redis).
  - Graceful `SIGTERM` shutdown: stop accepting new connections, close WS sockets with `1012` (Service Restart) so clients jitter-reconnect cleanly with `?since=<lastSeq>`, drain BullMQ jobs, and close PG/Redis pools.
  - Structured JSON logging (Fastify Pino) with request IDs, `matchId`, `seq`, and latency metrics—never logging passwords, JWTs, API keys, or full raw abusive chat text.

