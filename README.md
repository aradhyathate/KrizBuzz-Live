# Krikbuzz Live

Real-time, mobile-first cricket match centre built for the **India AI Open — Full Stack Development** track.

Delivers sub-second WebSocket fan-out across horizontally scaled API instances via Redis Pub/Sub, zero-gap sequence replay on reconnect, server-enforced over predictions & live leaderboard, rate-limited AI-moderated fan chat, non-blocking ball-by-ball AI commentary, grounded "Ask the Match" Q&A, 3-highlight innings summaries, GSAP 3 + Three.js motion visuals, and all three bonus features (Wicket Web Push, Offline PWA Scorecard, and Voice Ask the Match).

---

## Architecture & Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System diagram, trade-offs, security/scaling risks, 100k-fan bottleneck analysis, and deployment topology.
- [AGENTS.md](./AGENTS.md) — Fixed stack, preserved contracts, domain invariants, and engineering guardrails.
- [docs/API_SPEC.md](./docs/API_SPEC.md) — Exact REST & WebSocket protocol specification.
- [docs/DATA_MODEL.md](./docs/DATA_MODEL.md) — Prisma schema, constraints, indexes, cricket rules, and Redis keyspace.
- [docs/MOTION_DESIGN.md](./docs/MOTION_DESIGN.md) — GSAP 3 (`Core`, `ScrollTrigger`, `quickTo`, `ticker`), `@gsap/react`, and lazy Three.js architecture.
- [docs/AI_CONSTRAINTS.md](./docs/AI_CONSTRAINTS.md) — Provider abstraction, allowlisted Ask intents, and numeric anti-hallucination guardrails.
- [docs/TEST_REPORT.md](./docs/TEST_REPORT.md) — Actual verified Vitest, Playwright, and 50-client 2-instance WS load test measurements.
- [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) — Transparent build-time & runtime AI usage log.
- [docs/EVALUATOR_CHECKLIST.md](./docs/EVALUATOR_CHECKLIST.md) — Final submission checklist and walkthrough answers.

---

## Tech Stack

- **Frontend:** Next.js 15 (App Router), TypeScript, Tailwind CSS, `shadcn/ui`, TanStack Query
- **Motion & 3D:** GSAP 3 (`Core`, `ScrollTrigger`, `quickTo`, `ticker`), `@gsap/react` (`useGSAP`), lazy-loaded Three.js
- **Backend:** Node.js 22, Fastify 5, TypeScript, native `ws`
- **Database:** PostgreSQL 16 + Prisma 6
- **Realtime & Jobs:** Redis 7 (Pub/Sub, sliding-window rate limits, leader locks, push dedup) + BullMQ
- **AI:** Gemini API behind swappable `LLMProvider` abstraction (`FallbackLLMProvider` offline/CI default)
- **Testing:** Vitest + Playwright (mobile & desktop Chrome) + 50-client 2-instance WS load harness

---

## Quick Start (Local Development)

1. **Install dependencies:**
   ```bash
   pnpm install
   ```

2. **Configure environment variables:**
   Copy [.env.example](./.env.example) to `.env` and `apps/api/.env` (never commit `.env` files):
   ```bash
   cp .env.example .env
   cp .env.example apps/api/.env
   ```
   Optional production keys:
   - `GEMINI_API_KEY`: enables live Gemini API (empty falls back cleanly to deterministic `FallbackLLMProvider`).
   - `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`: enables browser Web Push for wickets (`npx web-push generate-vapid-keys`).

3. **Start PostgreSQL & Redis:**
   ```bash
   pnpm docker:up
   ```

4. **Apply database schema & seed match `demo`:**
   ```bash
   pnpm db:push
   pnpm db:seed
   ```

5. **Run API (`:4000`, auto-starts leader-locked `demo` simulator at `~2s`/ball) and Web (`:3000`):**
   ```bash
   pnpm dev
   ```
   Open `http://localhost:3000` (landing) or `http://localhost:3000/matches/demo` (live match centre).

### Dev Test Logins
Configured strictly via your local `.env` (no hardcoded production secrets):
- **Admin (simulator controls at `/admin`):** `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`
- **Fan (predictions & chat):** `SEED_FAN_EMAIL` / `SEED_FAN_PASSWORD`
- Anyone can also sign up at `/login` (public signup always creates role `fan`).

---

## Preserved External Contracts

| Endpoint / URL | Description |
|---|---|
| `GET /api/health` | Returns `{ "status": "ok" }` |
| `POST /api/auth/signup` | `{ email, password, name }` → `201 { token, user }` (always `fan`) |
| `POST /api/auth/login` | `{ email, password }` → `200 { token, user }` (Bearer JWT, Argon2id) |
| `GET /api/matches` | Lists matches with live scorecard summary |
| `GET /api/matches/:id/balls?since=<seq>` | Returns `{ balls: [...] }` strictly after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Replays missed balls then streams live (`type: "ball"`, increasing `seq`) |
| `POST /api/matches/:id/predictions` | `{ innings, over, bucket }` (`"0-5"`, `"6-10"`, `"11+"`), auth required |
| `GET /api/matches/:id/leaderboard` | Ranked live prediction leaderboard |
| `POST /api/matches/:id/chat` | `{ text }`, `429` > 5 msgs / 10s (shared Redis), `422` AI moderation block |
| `POST /api/matches/:id/ask` | `{ question }` → `{ answer, grounded, refused, ... }` |
| `POST /api/matches/:id/simulate` | Strictly `admin`-only simulator control |

---

## Feature Status Matrix

| ID | Feature | Status |
|---|---|---|
| **M1** | Auth (`signup`/`login`), Argon2id, Bearer JWT, server-enforced `fan`/`admin` | Complete |
| **M2** | Sequenced deliveries, legal-ball overs, run rate, transactional `FOR UPDATE` | Complete |
| **M3** | Native `ws` fan-out `< 1s`, subscribe-before-replay, dedup, gap recovery | Complete |
| **M4** | Next-over predictions, lock at over start, 10/3/0 scoring, partial overs, leaderboard | Complete |
| **M5** | Realtime chat, shared Redis 5/10s rate limit (`429`), AI moderation (`422`) | Complete |
| **M6a** | Non-blocking BullMQ 1-line AI commentary from structured ball data only | Complete |
| **M6b** | Grounded Ask the Match (intent-only LLM → PG queries, zero hallucination, refusals) | Complete |
| **M7** | Mobile-first broadcast UI, loading/empty/error states, a11y, GSAP 3 + Three.js | Complete |
| **G1** | Horizontal WS scaling across 2 API instances with Redis Pub/Sub | Complete |
| **G2** | AI innings summary with exactly 3 grounded highlights | Complete |
| **Bonus 1** | Wicket Web Push notifications (VAPID, SW, Redis dedup, `410` auto-prune) | Complete |
| **Bonus 2** | Installable PWA + offline IndexedDB scorecard clearly labeled *"Offline — Cached"* | Complete |
| **Bonus 3** | Voice "Ask the Match" (Web Speech API + speech synthesis, typed fallback, same grounded API) | Complete |

---

## Verification Commands

```bash
pnpm typecheck          # TypeScript check across contracts, api, web
pnpm lint               # ESLint check
pnpm format:check       # Prettier check
pnpm build              # Production build (contracts, api, Next.js web)
pnpm test               # Vitest unit, contract, DB, WS, RBAC, moderation & AI guardrail tests
pnpm test:load          # 50-client, 2-instance Redis Pub/Sub WS latency & replay benchmark
PW_CHANNEL=chrome pnpm test:e2e   # Playwright mobile (375x812) & desktop (1280x720) E2E
```

### Latest Verified Snapshot (see [docs/TEST_REPORT.md](./docs/TEST_REPORT.md))
- **Vitest (all packages):** `57 / 57` passed (`contracts` 4/4, `web` 4/4, `api` 49/49).
- **50-client, 2-instance WS load test:** `1000 / 1000` delivered, `0` missing, `0` duplicates, `0` ordering errors, `p99 = 8 ms` (localhost).
- **Playwright E2E (Chrome):** `10 / 10` passed in `9.2s` on mobile (`375×812`) & desktop (`1280×720`), incl. live WS, Ask AI refusal, reduced-motion fallback, PWA manifest & SW.

---

## Production Deployment

### Option A — Multi-Instance Docker Stack (Demonstrates G1)
Includes `postgres:16-alpine`, `redis:7-alpine`, **`api-1` + `api-2`** (shared Redis Pub/Sub + single leader-locked simulator), `web`, and `nginx` (persistent WebSocket upgrades + security headers):

```bash
cp .env.example .env   # set strong JWT_SECRET, POSTGRES_PASSWORD, GEMINI_API_KEY, VAPID_*
docker compose -f docker-compose.prod.yml up --build -d
# Seed once after migrations apply:
docker compose -f docker-compose.prod.yml exec api-1 pnpm --filter @krikbuzz/api db:seed
```

### Option B — Managed Cloud (HTTPS & WSS)
1. **PostgreSQL 16 + Redis 7:** Provision on Neon/Supabase/Railway + Upstash/Railway Redis.
2. **Backend (`apps/api`):** Deploy via [Dockerfile.api](./Dockerfile.api) on a host supporting **persistent WebSockets** (Railway, Render, Fly.io). Set `CORS_ORIGIN=https://<your-web-domain>`, `AUTO_START_SIMULATOR=true`, `JWT_SECRET`, `GEMINI_API_KEY`, `VAPID_*`.
3. **Frontend (`apps/web`):** Deploy on Vercel with `NEXT_PUBLIC_API_URL=https://<your-api-domain>` and `NEXT_PUBLIC_WS_URL=wss://<your-api-domain>/ws`.
4. **Monitoring:** Use `GET /api/health` (liveness), `GET /api/health/ready` (DB + Redis readiness), and Fastify Pino structured JSON logs (`matchId`, `seq`, `reqId`).

> *Note:* Replace all `.env` defaults before deploying publicly. Never commit `.env` files or secrets.

---

## AI Usage Log
- **Architecture & Code:** Designed and implemented with AI coding assistance following strict repository rules in `AGENTS.md` and `docs/*`, verified with real PostgreSQL, Redis, compiled servers, Vitest, Playwright Chrome, and 50-client WS benchmarking.
- **Runtime AI:** Gemini API (`gemini-3.5-flash-lite` default) behind `LLMProvider` strictly bounded by deterministic pre-filters, allowlisted query intents, and numeric post-verification guardrails (see [docs/AI_CONSTRAINTS.md](./docs/AI_CONSTRAINTS.md)).
