# AGENTS.md — Engineering Rules & Guardrails for Krikbuzz Live

This file defines non-negotiable conventions for any human or AI agent contributing to **Krikbuzz Live**.

## 1. Fixed Technology Stack (Do Not Replace)

- **Frontend:** Next.js (App Router) + TypeScript, Tailwind CSS + `shadcn/ui`, TanStack Query (`@tanstack/react-query`)
- **Animation & Physics:** GSAP 3 (`Core`, `ScrollTrigger`, `quickTo`, `ticker`) + `@gsap/react` (`useGSAP`) + Three.js
- **Backend:** Node.js + Fastify + TypeScript
- **Realtime:** Native WebSockets via `ws` (NO Socket.IO)
- **Database:** PostgreSQL + Prisma (`packages/db`)
- **Cache / PubSub / Jobs:** Redis + BullMQ
- **AI:** Gemini API behind `LLMProvider` abstraction (`apps/api/src/ai/provider.ts`)
- **Testing:** Vitest (unit/integration/contract) + Playwright (E2E)
- **Package Manager:** `pnpm` workspaces

Do not add competing frameworks (e.g., Express, NestJS, MongoDB, Socket.IO, Framer Motion) without explicit approval.

## 2. Preserved External Contracts

Never rename, remove, or alter the shape of these required endpoints or the WebSocket URL:

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` `{ email, password, name }` → `{ "token": "...", "user": { ... } }`
- `POST /api/auth/login` `{ email, password }` → `{ "token": "...", "user": { ... } }`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }`
- `WebSocket /ws?matchId=<id>&since=<seq>` — ball messages MUST include `"type": "ball"` and an increasing integer `"seq"`
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`bucket`: `"0-5"` | `"6-10"` | `"11+"`)
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{ text }` (HTTP `422` when blocked by AI moderation, `429` when > 5 msgs / 10s)
- `POST /api/matches/:id/ask` `{ question }` → `{ "answer": "..." }`
- `POST /api/matches/:id/simulate` (strictly `ADMIN` role only)

Full request/response specs live in [docs/API_SPEC.md](./docs/API_SPEC.md).

## 3. Architecture & Domain Invariants

1. **Monotonic `seq` forever:** Never reset `Match.currentSeq` when the `demo` match loops. Increment `Match.currentCycle` and emit `match_reset`.
2. **Transactional ball commit:** Every delivery MUST insert `Ball`, update `Innings`, update `PlayerInningsStats`, and increment `Match.currentSeq` inside ONE PostgreSQL transaction with row-level lock (`FOR UPDATE`).
3. **Legal balls only for overs & run rate:** `WIDE` and `NO_BALL` never advance `legalBalls`, `ballInOver`, or `overs`. Use shared helpers from `packages/shared/src/cricket`.
4. **Subscribe-before-replay on WS:** A reconnecting socket MUST register for live match events and buffer them *before* querying missed balls (`seq > since`). Drain buffer strictly after `replay_complete`, deduplicating by `seq <= lastSentSeq`.
5. **Non-blocking AI commentary:** Never `await` Gemini commentary generation inside the ball commit or WS broadcast path. Always enqueue via BullMQ (`ai-commentary`).
6. **Zero hallucinated stats:** `POST /api/matches/:id/ask` and G2 innings summaries MUST build a deterministic Fact Pack from PostgreSQL and pass every numeric token through `guardrails.ts` before returning.
7. **Server-enforced roles & locking:** Never trust client-supplied `role`, `userId`, `points`, or `status`. `signup` always assigns `FAN`. `simulate` checks `requireRole('ADMIN')`. Prediction locking and uniqueness (`UNIQUE (matchId, cycle, inningsNumber, over, userId)`) are enforced on the server/DB.
8. **Single-leader simulator:** Always acquire Redis lease `krikbuzz:lock:sim:{matchId}` before ticking `demo` so 2+ API/worker instances (G1) never emit duplicate balls.

## 4. Frontend, Motion & Accessibility Rules

- **Mobile-first:** Build and test layouts at `375px` width first, then progressively enhance for tablet/desktop.
- **TanStack Query + WS discipline:**
  - Use centralized query keys in `apps/web/src/lib/query-keys.ts` for all HTTP server state and mutations.
  - Guard cache merges by `seq` so delayed HTTP refetches never overwrite newer WebSocket ball/scorecard state.
- **GSAP 3 + `@gsap/react` + Three.js discipline** (see [docs/MOTION_DESIGN.md](./docs/MOTION_DESIGN.md)):
  - Register plugins (`ScrollTrigger`, `useGSAP`) and drive Three.js rendering exclusively through the centralized `gsap.ticker` helper in `apps/web/src/lib/motion/gsap-registry.ts`.
  - Always manage component animations with `useGSAP({ scope })` (and `contextSafe` for event handlers) from `@gsap/react` instead of raw `useEffect` GSAP cleanup.
  - Lazy-load Three.js (`next/dynamic`, `ssr: false`), cap `dpr` at `2`, pool particle buffers, dispose resources on unmount, pause when hidden/offscreen, and provide a `webglcontextlost` SVG fallback.
  - Respect `prefers-reduced-motion: reduce` via `gsap.matchMedia()`.
  - Suppress celebratory/trajectory animations while processing WS messages with `replayed: true`.
  - Text DOM scoreboard MUST update immediately from WS data without waiting for animations.
- **States & A11y (M7):** Every view requires loading skeleton, empty state, and recoverable error state. Keep semantic landmarks, keyboard focus indicators, `role="tablist"` navigation, and `aria-live="polite"` for live score changes.

## 5. Security & Repo Hygiene

- Never commit `.env` files, API keys, VAPID private keys, JWT secrets, or DB credentials.
- Validate all environment variables with Zod at startup (`apps/api/src/config/env.ts`).
- Keep `.env.example` updated whenever a new env var is introduced.
- Validate all HTTP request bodies, query params, and WS params with Zod schemas from `packages/shared`.
- Never use `dangerouslySetInnerHTML` or interpolate raw user text into HTML/SQL strings.

## 6. Code Organization & Verification Workflow

- Put shared DTOs, Zod schemas, cricket rules, and prediction math in `packages/shared`.
- Put Prisma schema, migrations, and seed logic in `packages/db`.
- Put route handlers thin (validate → call service → return DTO); business logic belongs in `apps/api/src/services/`.
- Keep `LLMProvider` swappable; unit/contract tests MUST use `FallbackLLMProvider` (no live Gemini network dependency in CI).
- Before finishing any implementation phase:
  1. Run `pnpm typecheck`
  2. Run `pnpm test` (Vitest unit + contract + integration)
  3. Run `pnpm test:e2e` (Playwright) for UI/realtime phases
  4. Verify required endpoints still match `docs/API_SPEC.md`
  5. Update feature status and AI usage log for the final `README.md` (before submission)

## 7. Scope Discipline

- Implement only M1–M7, G1–G2, and the three listed bonus features (wicket push notifications, offline scorecard PWA, voice Ask the match).
- Do not add unrelated features (payments, fantasy drafts, social follows, video streaming, etc.).
