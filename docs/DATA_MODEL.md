# Krikbuzz Live — Data Model & Storage Design

> **Engine:** PostgreSQL 16 + Prisma ORM (`packages/db/prisma/schema.prisma`)
> **Cache & Ephemeral State:** Redis 7

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
  User ||--o{ Prediction : submits
  User ||--o{ LeaderboardEntry : ranks_in
  User ||--o{ ChatMessage : posts
  User ||--o{ ModerationLog : audited_in
  User ||--o{ AiInteractionLog : asks
  User ||--o{ PushSubscription : subscribes

  Match ||--|| SimulatorState : driven_by
  Match ||--o{ Player : rosters
  Match ||--o{ Innings : contains
  Match ||--o{ Ball : records
  Match ||--o{ PlayerInningsStats : aggregates
  Match ||--o{ Prediction : accepts
  Match ||--o{ LeaderboardEntry : scores
  Match ||--o{ ChatMessage : hosts
  Match ||--o{ ModerationLog : tracks
  Match ||--o{ InningsSummary : summarizes
  Match ||--o{ AiInteractionLog : contextualizes

  Player ||--o{ PlayerInningsStats : accumulates
  Player ||--o{ Ball : striker_nonstriker_bowler

  User {
    string id PK
    string email UK
    string passwordHash
    string name
    enum role "FAN | ADMIN"
    datetime createdAt
    datetime updatedAt
  }

  Match {
    string id PK "e.g. demo"
    string title
    string shortA
    string shortB
    int oversPerInnings
    enum status "UPCOMING | LIVE | INNINGS_BREAK | COMPLETED"
    int currentCycle "Increments on demo reset"
    int currentSeq "Monotonic forever"
    int currentInnings "1 | 2"
    int currentOver "1-based active over"
    int currentLegalBall "0..6 in active over"
    string strikerId
    string nonStrikerId
    string currentBowlerId
    boolean isDemo
  }

  Innings {
    string id PK
    string matchId FK
    int cycle
    int inningsNumber "1 | 2"
    string battingTeam
    string bowlingTeam
    int runs
    int wickets
    int legalBalls
    int extras
    int wides
    int noBalls
    int byes
    int legByes
    int targetRuns
    enum status "IN_PROGRESS | COMPLETED"
  }

  Ball {
    string id PK
    string matchId FK
    int cycle
    int seq "UK (matchId, seq)"
    int inningsNumber
    int over "1-based"
    int ballInOver "1..6 for legal"
    int deliveryIndex "1..N incl extras"
    string strikerId FK
    string nonStrikerId FK
    string bowlerId FK
    int runsBat
    int runsExtras
    int runsTotal
    enum extraType "NONE | WIDE | NO_BALL | BYE | LEG_BYE"
    boolean isLegal
    boolean isWicket
    enum wicketType "nullable"
    string dismissedPlayerId
    string eventCode
    string commentaryText
    enum commentaryStatus "PENDING | READY | FAILED"
    string commentarySource
    datetime createdAt
  }

  PlayerInningsStats {
    string id PK
    string matchId FK
    int cycle
    int inningsNumber
    string playerId FK
    int runs
    int ballsFaced
    int fours
    int sixes
    boolean isOut
    string dismissalText
    int oversBowledLegal
    int runsConceded
    int wickets
    int wides
    int noBalls
    int dotBalls
  }

  Prediction {
    string id PK
    string matchId FK
    int cycle
    string userId FK
    int inningsNumber
    int over "1-based"
    enum bucket "ZERO_TO_FIVE | SIX_TO_TEN | ELEVEN_PLUS"
    int points "0 | 3 | 10 | null"
    int actualRuns
    enum actualBucket
    enum status "OPEN | LOCKED | SCORED"
    datetime createdAt
    datetime scoredAt
  }

  LeaderboardEntry {
    string id PK
    string matchId FK
    int cycle
    string userId FK
    int totalPoints
    int exactHits
    int adjacentHits
    int totalPredictions
    int currentStreak
    datetime updatedAt
  }

  ChatMessage {
    string id PK
    string matchId FK
    string userId FK
    string text
    enum status "PUBLISHED | DELETED"
    float moderationScore
    datetime createdAt
  }

  ModerationLog {
    string id PK
    string matchId FK
    string userId FK
    string textHash
    string excerptRedacted
    enum verdict "ALLOW | BLOCK"
    string reason
    string provider
    int latencyMs
    datetime createdAt
  }

  InningsSummary {
    string id PK
    string matchId FK
    int cycle
    int inningsNumber
    string summaryText
    json highlights "Array of 3 strings"
    json statsSnapshot
    string provider
    datetime createdAt
  }

  AiInteractionLog {
    string id PK
    string matchId FK
    string userId
    string question
    string answer
    boolean grounded
    boolean refused
    string provider
    string model
    int latencyMs
    json factsUsed
    datetime createdAt
  }

  PushSubscription {
    string id PK
    string userId FK
    string endpoint UK
    string p256dh
    string auth
    string matchId
    int failureCount
    datetime lastSuccessAt
  }

  SimulatorState {
    string matchId PK_FK
    boolean enabled
    boolean isPaused
    int intervalMs
    int seed
    int scenarioIndex
    datetime lastTickAt
  }
```

---

## 2. Enum Definitions & Domain Mapping

| Prisma Enum | Values | Wire/API Value |
|---|---|---|
| `Role` | `FAN`, `ADMIN` | `"fan"`, `"admin"` |
| `MatchStatus` | `UPCOMING`, `LIVE`, `INNINGS_BREAK`, `COMPLETED` | Same uppercase |
| `InningsStatus` | `IN_PROGRESS`, `COMPLETED` | Same uppercase |
| `ExtraType` | `NONE`, `WIDE`, `NO_BALL`, `BYE`, `LEG_BYE` | Same uppercase |
| `WicketType` | `BOWLED`, `CAUGHT`, `LBW`, `RUN_OUT`, `STUMPED`, `HIT_WICKET` | Same uppercase |
| `PredictionBucket` | `ZERO_TO_FIVE`, `SIX_TO_TEN`, `ELEVEN_PLUS` | `"0-5"`, `"6-10"`, `"11+"` |
| `PredictionStatus` | `OPEN`, `LOCKED`, `SCORED` | Same uppercase |
| `CommentaryStatus` | `PENDING`, `READY`, `FAILED` | Same uppercase |
| `ChatStatus` | `PUBLISHED`, `DELETED` | Same uppercase |
| `ModerationVerdict` | `ALLOW`, `BLOCK` | Same uppercase |

---

## 3. Critical Constraints & Indexes

| Table | Constraint / Index | Purpose |
|---|---|---|
| `User` | `UNIQUE (email)` | Case-insensitive lowercase email uniqueness |
| `Ball` | `UNIQUE (matchId, seq)` | Guarantees strictly increasing replayable sequence per match |
| `Ball` | `INDEX (matchId, seq)` | Fast `GET /balls?since=<seq>` & WS replay range scans |
| `Ball` | `INDEX (matchId, cycle, inningsNumber, over)` | Instant over-run aggregation for M4 prediction scoring |
| `Innings` | `UNIQUE (matchId, cycle, inningsNumber)` | Exactly 1 record per innings per cycle |
| `PlayerInningsStats` | `UNIQUE (matchId, cycle, inningsNumber, playerId)` | Atomic upsert on each delivery; instant M6b queries |
| `PlayerInningsStats` | `INDEX (matchId, cycle, inningsNumber, runs DESC)` | Top scorer query for "Ask the match" |
| `PlayerInningsStats` | `INDEX (matchId, cycle, inningsNumber, wickets DESC)` | Top bowler query for "Ask the match" |
| `Prediction` | `UNIQUE (matchId, cycle, inningsNumber, over, userId)` | Prevents double predictions per fan per over (M4) |
| `Prediction` | `INDEX (matchId, cycle, inningsNumber, over, status)` | Fast batch scoring after over completion |
| `LeaderboardEntry` | `UNIQUE (matchId, cycle, userId)` | One leaderboard row per user per cycle |
| `LeaderboardEntry` | `INDEX (matchId, cycle, totalPoints DESC, exactHits DESC, adjacentHits DESC, updatedAt ASC)` | Deterministic tie-breaking leaderboard reads |
| `ChatMessage` | `INDEX (matchId, createdAt DESC)` | Fast initial chat hydration |
| `InningsSummary` | `UNIQUE (matchId, cycle, inningsNumber)` | Idempotent G2 summary storage |
| `PushSubscription` | `UNIQUE (endpoint)` | Prevents duplicate wicket alerts to same browser endpoint |
| `OutboxEvent` (optional) | `INDEX (publishedAt, createdAt)` | Supports reliable post-commit event reconciliation if Redis drops |

---

## 4. Cricket Scoring Rules (Exact-to-the-Ball Semantics)

Implemented purely inside `packages/shared/src/cricket/` so backend, simulator, and unit tests share one source of truth:

- **Over numbering (`over`):** 1-based (`1..20` in T20).
  - Before any ball is bowled: `legalBalls = 0`, `overs = "0.0"`, `currentOver = 1` (predictions allowed for `over >= 1`).
  - Ball 1 (legal) is recorded with `over = 1, ballInOver = 1, overLabel = "0.1"`. At this moment `Prediction` rows for `over = 1` are **LOCKED**.
  - Ball 6 (legal) completes over 1: `legalBalls = 6, overs = "1.0"`. Scoring runs for `over = 1`. `Match.currentOver` becomes `2`.
- **Extras & legal balls:**
  - `NONE`: `isLegal = true`, `runsExtras = 0`, `runsTotal = runsBat`, batter faces ball.
  - `BYE` / `LEG_BYE`: `isLegal = true`, `runsBat = 0`, `runsTotal = runsExtras`, batter faces ball, **not** credited to batter runs or bowler runs conceded.
  - `WIDE`: `isLegal = false`, `runsBat = 0`, `runsExtras >= 1`, `runsTotal = runsExtras`, batter does **not** face ball, credited to bowler runs conceded & wides.
  - `NO_BALL`: `isLegal = false`, `runsExtras = 1` (penalty), `runsTotal = runsBat + 1`, batter faces ball (for strike/runs credited to batter), credited to bowler runs conceded & no-balls.
- **Run rate:** `legalBalls === 0 ? 0 : Number((runs / (legalBalls / 6)).toFixed(2))`.
- **Required run rate (2nd innings):** `remainingBalls = oversPerInnings * 6 - legalBalls`; `remainingRuns = targetRuns - runs`; if `remainingRuns <= 0` → `0`, else if `remainingBalls === 0` → `null`, else `Number((remainingRuns / (remainingBalls / 6)).toFixed(2))`.
- **Wicket attribution:** Bowler gets wicket credit for `BOWLED`, `CAUGHT`, `LBW`, `STUMPED`, `HIT_WICKET`. **No** bowler wicket credit for `RUN_OUT`.
- **Strike rotation:** Rotate striker/non-striker on odd completed runs (`runsBat % 2 === 1` for `NONE`/`NO_BALL`, `runsExtras % 2 === 1` for `BYE`/`LEG_BYE`, `(runsExtras - 1) % 2 === 1` for `WIDE`), and rotate again at the end of every completed over (`isLegal && ballInOver === 6`). On wicket, next unused player in batting order replaces `dismissedPlayerId`.

---

## 5. Redis Keyspace Design

| Key Pattern | Type | TTL | Purpose |
|---|---|---|---|
| `krikbuzz:match:{id}:events` | Pub/Sub Channel | N/A | Cross-instance real-time fan-out (`ball`, `commentary`, `chat`, `leaderboard`, `innings_summary`, `match_reset`) |
| `krikbuzz:match:{id}:recent_balls` | Sorted Set (score = `seq`) | 6h | Hot replay buffer holding last 200 balls; fallback to PG if `since` predates buffer min |
| `krikbuzz:match:{id}:snapshot` | String (JSON) | 30s | Cached live scorecard & active batters/bowler; refreshed on every ball commit |
| `krikbuzz:match:{id}:leaderboard` | Sorted Set (`userId` → score) | 10m | Live ranked leaderboard; invalidated on over scoring |
| `krikbuzz:rl:chat:{id}:{userId}` | Sorted Set / Lua window | 15s | Sliding-window rate limiter: max `5` messages / `10,000 ms` |
| `krikbuzz:rl:ask:{id}:{key}` | String counter | 60s | Ask-the-match abuse/cost throttle (e.g., 15 req/min per user or IP) |
| `krikbuzz:lock:sim:{id}` | String (SET NX PX) | 10s | Leader election lock preventing dual simulators across G1 instances |
| `krikbuzz:ask_cache:{id}:{seq}:{hash}` | String (JSON) | 60s | Optional exact-match cache keyed to current `seq` for repeat questions |
| `bull:*` | BullMQ internal | Managed | Queues: `ai-commentary`, `ai-innings-summary`, `prediction-scoring`, `push-notifications`, `match-simulator`, `maintenance` |

---

## 6. Demo Cycle Retention Policy

Because `demo` runs forever (`>= 1` ball every 3s ≈ 28,800 balls/day ≈ 120 T20 cycles/day):
- **`Match.currentSeq` never resets** — monotonic forever across cycles.
- The `maintenance` BullMQ job runs hourly and deletes rows from `Ball`, `Innings`, `PlayerInningsStats`, `Prediction`, `LeaderboardEntry`, and `InningsSummary` where `cycle < match.currentCycle - 2`.
- Keeps PostgreSQL storage flat (`< 100 MB` indefinitely) while retaining the active cycle plus 2 full prior cycles for late reconnect replays and auditability.
