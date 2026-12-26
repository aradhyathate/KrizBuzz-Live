# Krikbuzz Live — AI Usage, Grounding & Guardrails

All AI functionality runs through a single swappable provider interface (`LLMProvider` in `apps/api/src/ai/provider.ts`).

| Feature | Provider Role | Execution Mode | Hallucination & Safety Guardrail | Fallback Behavior |
|---|---|---|---|---|
| **Ball-by-ball commentary (M6a)** | Generates 1-line text from structured ball JSON only | Async via BullMQ (`ai-commentary`) — never blocks ball commit or WS broadcast | `sanitizeOneLineCommentary()` (<= 180 chars, no markdown) + `verifyTextNumbersAgainstFacts()` against ball payload | Deterministic cricket template stored in `BallCommentary` |
| **Ask the Match (M6b)** | **Question interpretation ONLY** → allowlisted JSON intent | Sync (`POST /api/matches/:id/ask`) | LLM never writes stats; backend validates intent against `askIntentSchema`, runs allowlisted PostgreSQL queries, and renders deterministic answers | Deterministic keyword classifier; out-of-scope questions politely refused |
| **Innings Summary (G2)** | Summarizes completed innings with **exact 3 highlights** | Async via BullMQ (`ai-innings-summary`) on innings end | Enforces `highlights.length === 3` + `verifyTextNumbersAgainstFacts()` against DB Fact Pack | Deterministic 3-highlight summary from stored DB stats |
| **Fan Chat Moderation (M5)** | Classifies untrusted text delimited by `<MESSAGE>` tags | Sync before DB save & WS broadcast | Deterministic NFKC pre-filter runs first; `422 MESSAGE_BLOCKED` on abuse; redacted SHA-256 audit log (`ModerationLog`) | Configurable `MODERATION_FAIL_MODE=open|closed` (deterministic abuse always blocked) |

## Allowlisted "Ask the Match" Intents
`CURRENT_SCORE`, `TOP_SCORER`, `TOP_BOWLER`, `RUN_RATE`, `EXTRAS`, `BOUNDARIES`, `RECENT_BALLS`, `OVER_SUMMARY`, `PREDICTION_STATS`, `INNINGS_SUMMARY`, `OUT_OF_SCOPE`.

Questions about future winners, weather, player career/Test/ODI averages, news, or anything absent from the live PostgreSQL tables classify as `OUT_OF_SCOPE` and return a grounded refusal with `refused: true` and zero fabricated numbers.

## Provider Configuration
- `LLM_PROVIDER=gemini` with `GEMINI_API_KEY` enables `GeminiLLMProvider` (`gemini-3.5-flash-lite` default, `2.5s` timeout).
- Empty `GEMINI_API_KEY`, `LLM_PROVIDER=fallback`, or automated CI/Vitest tests automatically use `FallbackLLMProvider`.
- Every Ask interaction is logged to `AiInteractionLog` for auditability.
