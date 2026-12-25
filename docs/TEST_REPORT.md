# Krikbuzz Live — Phase 11 Verification & Test Report

> **Date:** 2026-12-26
> **Environment:** Windows · Node.js `v22.18.0` · pnpm `10.0.0` · Docker Desktop (`postgres:16-alpine`, `redis:7-alpine`) · Google Chrome (Playwright `channel: 'chrome'`)
> **Policy:** Every number below comes from actual command executions in this repository.

---

## 1. Executive Summary

| Suite / Gate | Command | Result | Details |
|---|---|---|---|
| **Prettier Format** | `pnpm format` / `format:check` | **PASS** | All workspace files conform |
| **TypeScript Typecheck** | `pnpm typecheck` | **PASS** | `contracts`, `api`, `web` — 0 errors |
| **ESLint** | `pnpm lint` | **PASS** | 0 errors, 0 warnings |
| **Production Build** | `pnpm build` | **PASS** | Next.js (`/` `2.97 kB`, `/matches/[id]` `11 kB`, Three.js lazy chunk), Fastify API, Contracts |
| **Vitest (Unit + Contract + Integration)** | `pnpm test` | **PASS** | **55 / 55 passed** (`contracts` 4/4, `web` 4/4, `api` 47/47) |
| **50-Client 2-Instance WS Load Test** | `pnpm test:load` | **PASS** | **1000 / 1000** delivered, `0` missing, `0` duplicates, `0` ordering errors, `p99 = 8 ms` |
| **Playwright E2E (Mobile + Desktop)** | `PW_CHANNEL=chrome playwright test` | **PASS** | **8 / 8 passed** in `8.6s` (`375×812` & `1280×720`) |

---

## 2. Requirements Audit Matrix (M1–M7, G1, G2)

| ID | Requirement | Status | Verification Evidence |
|---|---|---|---|
| **M1** | Auth (`signup`/`login`), Bearer JWT, `fan`/`admin` server-enforced | **PASS** | `auth.test.ts` (9/9): Argon2id hashing, role escalation strip, duplicate `409`, expired JWT `401`, RBAC `403` |
| **M2** | Sequenced deliveries, runs/wickets/overs (legal only)/run rate | **PASS** | `db-persistence.test.ts` (8/8) + `scoring-and-simulator.test.ts` (7/7): 10 concurrent commits → gapless `1..10`, wide/no-ball do not advance overs |
| **M3** | WS fan-out `< 1s` (50 clients), reconnect replay `since=<seq>` | **PASS** | `ws-realtime.test.ts` (5/5) + `pnpm test:load`: `p99 = 8 ms`, 5× reconnect replay `missing=0, orderErrors=0` |
| **M4** | Predictions (`0-5`/`6-10`/`11+`), lock at over start, 1/fan/over, 10/3/0, partial overs, live leaderboard | **PASS** | `predictions-and-leaderboard.test.ts` (5/5): 5 concurrent duplicates → `1×201` + `4×409`, lock `409`, partial final over scored, WS leaderboard broadcast |
| **M5** | Realtime chat, 5 msgs / 10s RL (`429`), AI moderation (`422`) | **PASS** | `chat-moderation.test.ts` (5/5): 2-instance shared Redis Lua RL, `422` pre-filter & LLM block, zero DB save/broadcast on block, outage fail-open & fail-closed |
| **M6a** | Async 1-line AI commentary from ball data only (non-blocking) | **PASS** | `ai-features.test.ts`: BullMQ `ai-commentary` queue, hallucination rejected (`999th` caught), fallback on provider crash, never blocks `ball` broadcast |
| **M6b** | Grounded Ask the Match (never invents stats, refuses out-of-scope) | **PASS** | `ai-features.test.ts` + Playwright E2E: intent-only LLM → allowlisted PG queries; `"Who will win this match?"` refused live in Chrome |
| **M7** | Responsive mobile UI, loading/empty/error states, keyboard & screen-reader basics | **PASS** | Playwright mobile `375×812` & desktop `1280×720`: zero horizontal overflow, skip link, `aria-live="polite"`, `role="tablist"`, `prefers-reduced-motion` SVG fallback |
| **G1** | Scale WS hub across 2 instances with Redis Pub/Sub | **PASS** | `ws-realtime.test.ts` + `chat-moderation.test.ts` + `pnpm test:load`: commit/chat on `:4011` delivered to `:4012` via Redis Pub/Sub |
| **G2** | AI innings summary with exact 3 highlights on innings end | **PASS** | `ai-features.test.ts`: hallucinated stats & provider crash both yield exact 3 grounded highlights persisted & published via WS |

---

## 3. Detailed Measurements — 50-Client, 2-Instance WS Load Test

Actual stdout from `pnpm test:load` (`apps/api/dist/server.js` on ports `4011` and `4012`, sharing local PostgreSQL 16 + Redis 7):

| Metric | Measured Value | Target |
|---|---|---|
| Concurrent Clients | `50` (25 on `:4011`, 25 on `:4012`) | `50` |
| Balls Published | `20` (via `:4011`, fanned out via Redis Pub/Sub) | — |
| Total Deliveries | `1000 / 1000` | `100%` |
| Missing Messages | `0` | `0` |
| Duplicate Messages | `0` | `0` |
| Ordering Errors | `0` | `0` |
| Latency `min` / `p50` | `2 ms` / `4 ms` | — |
| Latency `p95` / `p99` / `max` | `6 ms` / `8 ms` / `8 ms` | `< 1000 ms` |
| Worst Client `p95` | `8 ms` | `< 1000 ms` |
| Reconnect Replay (5 clients, `since=5`) | `missing=0`, `orderErrors=0` (`15` balls each) | `0` errors |

*Note: Localhost measurements exclude real-world WAN/mobile network RTT.*

---

## 4. Vitest Suite Breakdown (`55 / 55` Passed)

- **`packages/contracts` (4 tests):** Health schema, signup email normalization & role stripping, prediction bucket enum, WS `ball` contract (`type: "ball"` + `seq`).
- **`apps/web` (4 tests):** TanStack Query keys, deterministic Three.js trajectory math (`4`/`6`/`W`), `disposeObjectTree` + `disposeRenderer` resource cleanup verification, `registerTickerTask` GSAP ticker attach/detach leak check.
- **`apps/api` (47 tests across 8 files):**
  - `health.test.ts` (2)
  - `db-persistence.test.ts` (8)
  - `auth.test.ts` (9)
  - `scoring-and-simulator.test.ts` (7)
  - `ws-realtime.test.ts` (5)
  - `predictions-and-leaderboard.test.ts` (5)
  - `chat-moderation.test.ts` (5)
  - `ai-features.test.ts` (6 — incl. background job crash resilience)

---

## 5. Playwright E2E Results (`8 / 8` Passed in `8.6s`)

Executed against live `apps/api/dist/server.js` (`:4000`, `AUTO_START_SIMULATOR=true`) and `next start` (`:3000`) using Google Chrome (`PW_CHANNEL=chrome`):

- `[mobile-chromium 375×812]` landing page loads live matches, zero horizontal overflow — **PASS (1.5s)**
- `[desktop-chromium 1280×720]` landing page loads live matches, zero horizontal overflow — **PASS (1.7s)**
- `[mobile-chromium 375×812]` match centre WS connection, scoreboard, mobile `Ask AI` tab, out-of-scope refusal — **PASS (2.7s)**
- `[desktop-chromium 1280×720]` match centre WS connection, scoreboard, out-of-scope refusal — **PASS (2.4s)**
- `[mobile-chromium 375×812]` login/signup toggle & admin RBAC gate — **PASS (1.3s)**
- `[desktop-chromium 1280×720]` login/signup toggle & admin RBAC gate — **PASS (1.4s)**
- `[mobile-chromium 375×812]` `prefers-reduced-motion: reduce` SVG pitch fallback — **PASS (1.5s)**
- `[desktop-chromium 1280×720]` `prefers-reduced-motion: reduce` SVG pitch fallback — **PASS (1.5s)**

---

## 6. Real Issues Discovered & Fixed During Verification

1. **Numeric guardrail regex edge case (Phase 8):** `NUMBER_TOKEN_REGEX = /\b\d+(?:\.\d+)?\b/g` missed suffixed numbers like `"999th"`. Fixed to `/\d+(?:\.\d+)?/g` so ordinal/suffixed hallucinations are always caught and replaced with deterministic fallback text.
2. **CORS origin mismatch for `127.0.0.1` (Phase 11 Playwright run):** Default `.env.example` allowed only `http://localhost:3000`, causing browser requests from `http://127.0.0.1:3000` to fail CORS during E2E. Updated `.env.example` to `http://localhost:3000,http://127.0.0.1:3000`; all 8 Chrome E2E tests passed immediately after.
3. **Argon2id & `ws` TypeScript strictness (Phases 3 & 5):** Resolved via `as const` on `ARGON2_OPTIONS` and `event: object` in `sendJson`.

---

## 7. Known Scope & Environment Notes

- **Live Gemini API calls:** Automated CI/Vitest suites run deterministically using `FallbackLLMProvider` and mock providers (no live Gemini key required or committed). Configure `GEMINI_API_KEY` in production to enable live Gemini commentary, moderation, intent classification, and summaries.
- **Bonus features (optional +30):** Not yet implemented (wicket Web Push, offline PWA service worker/IndexedDB scorecard, voice Ask the Match) — ready as Phase 12 if requested.
- **Pre-existing harmless warnings:** Prisma 6 deprecation note for `package.json#prisma`, and Next.js ESLint plugin notice in root flat config.
## 8. Phase 12 Final Update (Bonuses + Production Boot Check)

- **Added:** `apps/api/test/push-notifications.test.ts` (2 tests — auth, persistence, Redis NX duplicate prevention, `410` auto-pruning, unsubscribe) and Playwright PWA checks (`/manifest.json` & `/sw.js`).
- **Real bug caught & fixed:** Node 22 native ESM threw `SyntaxError: The requested module 'web-push' does not provide an export named 'default'` when booting compiled `apps/api/dist/server.js`. Fixed via `import * as webpush from 'web-push';` in `apps/api/src/services/push.service.ts`.
- **Updated Totals:**
  - Vitest: **57 / 57 passed** (`contracts` 4/4, `web` 4/4, `api` 49/49)
  - Playwright E2E (`PW_CHANNEL=chrome`, live API + Web): **10 / 10 passed in 9.2s** (5 mobile `375×812` + 5 desktop `1280×720`)
- **Cloud Deployment Status:** Production Docker + multi-instance Nginx config added (`Dockerfile.api`, `Dockerfile.web`, `docker-compose.prod.yml`, `infra/nginx.conf`). No remote cloud URL has been fabricated or claimed as deployed because no hosting credentials are connected in this environment.

