# Krikbuzz Live — AI Usage Log

This document transparently records how AI was used both **during engineering** and **at runtime inside the application**.

## 1. Engineering / Build-Time AI Usage

| Phase | Scope | Verification Performed |
|---|---|---|
| **Architecture** | Authored `ARCHITECTURE.md`, `AGENTS.md`, `docs/API_SPEC.md`, `docs/DATA_MODEL.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/MOTION_DESIGN.md` | Cross-checked all required REST/WS contracts verbatim against the brief |
| **Phase 1 — Foundation** | Scaffolded pnpm monorepo (`apps/web`, `apps/api`, `packages/contracts`), Docker Compose, Zod env validation, `GET /api/health` | Verified live PG + Redis readiness probe, build, lint, format, Vitest |
| **Phase 2 — Database** | Prisma schema (incl. `BallCommentary`), SQL migration, repositories, transaction-safe `FOR UPDATE` sequencing, env-based seed | 8/8 live PostgreSQL persistence & 10-way concurrent sequence tests |
| **Phase 3 — Auth & RBAC** | Argon2id password hashing, `jose` HS256 JWT, `requireAuth`, `requireRole`, `/api/auth/signup` & `/login` | 9/9 auth/escalation/expiry/RBAC tests |
| **Phase 4 — Scoring & Sim** | Exact cricket scoring engine, innings transitions, demo infinite loop preserving `seq`, Redis leader lock, admin `simulate` route | 7/7 scoring, transition, lock exclusivity & RBAC tests |
| **Phase 5 — WS & Redis** | Native `ws` hub, subscribe-before-replay, dedup, gap recovery, Redis Pub/Sub across 2 API instances | 5/5 integration tests + 50-client 2-instance load test (`p99 = 8 ms`, `0` missing/dup/order errors) |
| **Phase 6 — Predictions** | Atomic over-start locking, unique constraints, 10/3/0 scoring, partial final overs, live WS leaderboard | 5/5 concurrency, lock, scoring, partial over & WS tests |
| **Phase 7 — Chat & Mod** | Shared Redis Lua sliding-window rate limit (5/10s), `LLMProvider` moderation, redacted `ModerationLog` | 5/5 tests across 2 instances (`422`, `429`, fail-open/closed) |
| **Phase 8 — Gemini AI** | `GeminiLLMProvider` + `FallbackLLMProvider`, BullMQ commentary & 3-highlight summary workers, intent-only grounded Ask | Caught & fixed `\b\d+\b` regex miss on `"999th"`; 6/6 AI guardrail & crash resilience tests |
| **Phase 9 — Frontend** | Next.js 15 App Router, Tailwind, `shadcn/ui`, TanStack Query, resilient WS hook, all match centre views | Build, SSR probe, and live Chrome E2E |
| **Phase 10 — Motion/3D** | GSAP 3 (`Core`, `ScrollTrigger`, `quickTo`, single `ticker`), `@gsap/react` (`useGSAP`), lazy Three.js pitch/ball/particles | Disposal & ticker leak Vitest checks + `prefers-reduced-motion` Chrome E2E |
| **Phase 11 — Verification** | Full audit, caught & fixed `127.0.0.1` CORS origin mismatch in `.env.example`, generated `docs/TEST_REPORT.md` | 55/55 Vitest + 8/8 Chrome E2E + 50-client load test |
| **Phase 12 — Bonuses** | Wicket Web Push (VAPID, Redis dedup, `410` prune), PWA manifest/SW/IndexedDB offline view, Voice Ask | Caught & fixed Node 22 ESM `web-push` default import; 57/57 Vitest + 10/10 Chrome E2E |
| **Phase 13 — Deploy Prep** | `Dockerfile.api`, `Dockerfile.web`, `docker-compose.prod.yml`, `infra/nginx.conf`, `README.md`, `EVALUATOR_CHECKLIST.md` | Workspace secret scan + production build readiness |

## 2. Runtime AI Usage

- **Provider:** Gemini API (`gemini-3.5-flash-lite` default) behind `LLMProvider` (`apps/api/src/ai/provider.ts`).
- **Automated fallback:** `FallbackLLMProvider` is used automatically in CI, Vitest, or when `GEMINI_API_KEY` is unset.
- **Anti-hallucination design:** Full details in [AI_CONSTRAINTS.md](./AI_CONSTRAINTS.md).
  - **Ask the Match** uses Gemini *only* for allowlisted intent classification; numbers and player names come strictly from PostgreSQL.
  - **Commentary & Innings Summaries** run asynchronously via BullMQ and pass every numeric token through `verifyTextNumbersAgainstFacts()`.
  - **Chat Moderation** runs a deterministic pre-filter first, treats user text as untrusted delimited data, and blocks abusive messages with HTTP `422` before saving or broadcasting.
