# Krikbuzz Live — API & WebSocket Specification

> **Base URL (HTTP):** `/api`
> **WebSocket URL:** `/ws?matchId=<id>&since=<seq>`
> **Auth Header:** `Authorization: Bearer <token>`
> **Content-Type:** `application/json`

All **Required Contract** endpoints preserve the exact path, HTTP method, request body fields, and response contract specified in the problem statement. Additional **Supporting Endpoints** are clearly labeled.

---

## 1. Error Response Format & Status Codes

All non-2xx HTTP responses return a consistent JSON structure:

```json
{
  "error": "ERROR_CODE",
  "message": "Human-readable explanation",
  "details": {}
}
```

| Status | Typical Usage |
|---|---|
| `200` | Success (read, login, chat allowed, ask, simulate) |
| `201` | Created (signup, prediction created) |
| `400` | Validation error (Zod schema failure, invalid `since`, invalid `bucket`) |
| `401` | Missing/invalid/expired Bearer JWT |
| `403` | Authenticated but insufficient role (e.g., `FAN` calling `simulate`) |
| `404` | Match or resource not found |
| `409` | Duplicate email, duplicate prediction, or prediction locked for started over |
| `422` | AI moderation blocked abusive chat message (`MESSAGE_BLOCKED`) |
| `429` | Rate limit exceeded (`> 5` chat messages per `10s`; includes `Retry-After` header) |
| `500` | Unexpected server error (stack trace never exposed) |

---

## 2. Required Contract Endpoints

### 2.1 Health Check
- **Method & Path:** `GET /api/health`
- **Auth:** Public
- **Response `200 OK`:**
```json
{
  "status": "ok"
}
```
*(Optional diagnostic detail belongs in `GET /api/health/ready` so `GET /api/health` strictly returns `{ "status": "ok" }`.)*

---

### 2.2 Sign Up (M1)
- **Method & Path:** `POST /api/auth/signup`
- **Auth:** Public
- **Request Body:**
```json
{
  "email": "fan@example.com",
  "password": "StrongPassword123!",
  "name": "Aarav Sharma"
}
```
- **Validation:** `email` valid lowercase email; `password` min 8 chars; `name` trimmed 2–80 chars. Any client-provided `role` field is stripped/ignored; role is always `"fan"` (stored as `FAN`).
- **Response `201 Created`:**
```json
{
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "usr_clx...",
    "email": "fan@example.com",
    "name": "Aarav Sharma",
    "role": "fan",
    "createdAt": "2026-12-26T00:00:00.000Z"
  }
}
```
- **Errors:** `400` validation, `409` `EMAIL_ALREADY_EXISTS`.

---

### 2.3 Login (M1)
- **Method & Path:** `POST /api/auth/login`
- **Auth:** Public
- **Request Body:**
```json
{
  "email": "fan@example.com",
  "password": "StrongPassword123!"
}
```
- **Response `200 OK`:**
```json
{
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "usr_clx...",
    "email": "fan@example.com",
    "name": "Aarav Sharma",
    "role": "fan",
    "createdAt": "2026-12-26T00:00:00.000Z"
  }
}
```
- **Errors:** `400` validation, `401` `INVALID_CREDENTIALS` (generic message; prevents user enumeration).

---

### 2.4 List Matches (M2)
- **Method & Path:** `GET /api/matches`
- **Auth:** Public
- **Response `200 OK`:**
```json
{
  "matches": [
    {
      "id": "demo",
      "title": "India vs Australia — Demo T20",
      "teamA": "India",
      "teamB": "Australia",
      "shortA": "IND",
      "shortB": "AUS",
      "venue": "Wankhede Stadium, Mumbai",
      "oversPerInnings": 20,
      "status": "LIVE",
      "isDemo": true,
      "currentCycle": 1,
      "currentSeq": 42,
      "currentInnings": 1,
      "currentOver": 7,
      "scorecard": {
        "inningsNumber": 1,
        "battingTeam": "IND",
        "bowlingTeam": "AUS",
        "runs": 54,
        "wickets": 1,
        "legalBalls": 40,
        "overs": "6.4",
        "runRate": 8.1,
        "extras": 3,
        "targetRuns": null,
        "requiredRunRate": null
      }
    }
  ]
}
```

---

### 2.5 List Balls Since Sequence (M2, M3)
- **Method & Path:** `GET /api/matches/:id/balls?since=<seq>`
- **Auth:** Public
- **Query Params:**
  - `since` (optional integer `>= 0`, default `0`): return all balls with `seq > since` ordered strictly by `seq ASC`.
  - `limit` (optional integer `1..500`, default `200`).
- **Response `200 OK`:**
```json
{
  "balls": [
    {
      "seq": 41,
      "cycle": 1,
      "innings": 1,
      "over": 7,
      "ballInOver": 3,
      "deliveryIndex": 3,
      "overLabel": "6.3",
      "striker": { "id": "p_1", "name": "R. Sharma" },
      "nonStriker": { "id": "p_2", "name": "V. Kohli" },
      "bowler": { "id": "p_12", "name": "P. Cummins" },
      "runsBat": 4,
      "runsExtras": 0,
      "runsTotal": 4,
      "extraType": "NONE",
      "isLegal": true,
      "isWicket": false,
      "wicketType": null,
      "dismissedPlayer": null,
      "eventCode": "4",
      "commentary": "Crisp cover drive through the gap for four!",
      "commentaryStatus": "READY",
      "scoreAfter": {
        "runs": 53,
        "wickets": 1,
        "overs": "6.3",
        "runRate": 8.15
      },
      "createdAt": "2026-12-26T00:05:10.000Z"
    }
  ]
}
```
- **Errors:** `400` invalid `since`, `404` `MATCH_NOT_FOUND`.

---

### 2.6 Submit Prediction (M4)
- **Method & Path:** `POST /api/matches/:id/predictions`
- **Auth:** Bearer JWT (`fan` or `admin`)
- **Request Body:**
```json
{
  "innings": 1,
  "over": 8,
  "bucket": "6-10"
}
```
- **Validation:**
  - `innings`: integer `1` or `2`.
  - `over`: integer `1..oversPerInnings` (1-based over index; e.g., `over: 8` covers `"7.1"`–`"7.6"`).
  - `bucket`: exact enum `"0-5" | "6-10" | "11+"`.
- **Business Rules:**
  - Rejected with `409 PREDICTION_LOCKED` if `innings < match.currentInnings`, or `match.status` is `COMPLETED`, or the first delivery of `(cycle, innings, over)` already exists in DB.
  - Rejected with `409 DUPLICATE_PREDICTION` if user already predicted this `(matchId, cycle, innings, over)`.
- **Response `201 Created`:**
```json
{
  "prediction": {
    "id": "pred_clx...",
    "matchId": "demo",
    "cycle": 1,
    "innings": 1,
    "over": 8,
    "bucket": "6-10",
    "status": "OPEN",
    "points": null,
    "actualRuns": null,
    "actualBucket": null,
    "createdAt": "2026-12-26T00:05:12.000Z"
  }
}
```

---

### 2.7 Match Leaderboard (M4)
- **Method & Path:** `GET /api/matches/:id/leaderboard`
- **Auth:** Public
- **Query Params:** `limit` (optional `1..100`, default `50`).
- **Response `200 OK`:**
```json
{
  "matchId": "demo",
  "cycle": 1,
  "leaderboard": [
    {
      "rank": 1,
      "userId": "usr_clx...",
      "name": "Aarav Sharma",
      "points": 23,
      "exactHits": 2,
      "adjacentHits": 1,
      "totalPredictions": 4,
      "currentStreak": 2
    }
  ]
}
```

---

### 2.8 Fan Chat Message (M5)
- **Method & Path:** `POST /api/matches/:id/chat`
- **Auth:** Bearer JWT (`fan` or `admin`)
- **Request Body:**
```json
{
  "text": "What a shot through covers!"
}
```
- **Validation:** `text` trimmed string `1..500` chars.
- **Rate Limit:** `5` requests per `10` seconds per `(matchId, userId)` via Redis sliding-window Lua script → `429 RATE_LIMIT_EXCEEDED` with `Retry-After` header.
- **AI Moderation:**
  - Deterministic pre-filter + `LLMProvider.moderateChat(text)`.
  - If abusive → **`422 Unprocessable Entity`**:
```json
{
  "error": "MESSAGE_BLOCKED",
  "message": "Your message violates community guidelines.",
  "reason": "harassment"
}
```
- **Response `201 Created`:**
```json
{
  "message": {
    "id": "msg_clx...",
    "matchId": "demo",
    "userId": "usr_clx...",
    "userName": "Aarav Sharma",
    "text": "What a shot through covers!",
    "createdAt": "2026-12-26T00:05:15.000Z"
  }
}
```
  *(Also broadcast immediately to `/ws?matchId=<id>` clients as `type: "chat"`.)*

---

### 2.9 Ask the Match (M6b)
- **Method & Path:** `POST /api/matches/:id/ask`
- **Auth:** Public (or Bearer JWT if signed in — rate limited per userId or IP for cost safety)
- **Request Body:**
```json
{
  "question": "Who is the top scorer?"
}
```
- **Validation:** `question` trimmed string `3..300` chars.
- **Response `200 OK`:**
```json
{
  "answer": "R. Sharma is the top scorer in the current innings with 32 runs off 21 balls (4 fours, 1 six).",
  "grounded": true,
  "refused": false,
  "sourceSeq": 42
}
```
*(When the question cannot be answered from stored match data—e.g., future outcome, weather, historical stats—returns `200 OK` with a polite refusal in `"answer"`, `"grounded": true`, `"refused": true`, never inventing numbers.)*

---

### 2.10 Simulate Match Action (Admin Only)
- **Method & Path:** `POST /api/matches/:id/simulate`
- **Auth:** Bearer JWT with **`role === "admin"`** (`401` if unauthenticated, `403` if `"fan"`)
- **Request Body (optional — defaults to `{ "action": "step" }` if omitted):**
```json
{
  "action": "step",
  "intervalMs": 2500,
  "outcome": "SIX"
}
```
- **Supported `action` values:**
  - `"step"` (default): immediately emit 1 ball (optional forced `outcome` for deterministic testing: `"DOT" | "ONE" | "TWO" | "THREE" | "FOUR" | "SIX" | "WICKET" | "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE"`).
  - `"start"`: enable continuous loop at `intervalMs` (min `500`, default `2500`, max `10000`).
  - `"pause"`: pause automatic ticking.
  - `"reset"`: start new `cycle` while preserving monotonic `seq`.
  - `"complete_over"`: emit legal balls until current over completes (triggers M4 scoring).
  - `"complete_innings"`: end current innings immediately (triggers G2 summary).
- **Response `200 OK`:**
```json
{
  "matchId": "demo",
  "action": "step",
  "cycle": 1,
  "seq": 43,
  "enabled": true,
  "intervalMs": 2500,
  "ball": { "...": "same shape as /balls item" }
}
```

---

## 3. Supporting Endpoints (Additive)

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /api/health/ready` | Public | Readiness probe verifying PostgreSQL + Redis connectivity |
| `GET /api/auth/me` | Bearer JWT | Return current authenticated user profile |
| `GET /api/matches/:id` | Public | Match detail, live scorecard, active batters/bowler, over state, latest innings summaries |
| `GET /api/matches/:id/predictions/me` | Bearer JWT | Current user's predictions & points for current cycle |
| `GET /api/matches/:id/chat?limit=50&before=<iso>` | Public | Paginated recent clean chat history for hydration |
| `GET /api/matches/:id/summaries` | Public | G2 AI innings summaries (`highlights` array of 3 strings) |
| `GET /api/push/vapid-public-key` | Public | Bonus: Public VAPID key for browser push subscription |
| `POST /api/push/subscribe` | Bearer JWT | Bonus: Register Web Push subscription for wicket alerts |
| `DELETE /api/push/subscribe` | Bearer JWT | Bonus: Remove Web Push subscription |

---

## 4. WebSocket Protocol Specification

### 4.1 Connection URL
```
ws(s)://<host>/ws?matchId=<matchId>&since=<seq>
```
- `matchId` (required): e.g. `demo`. Unknown match closes socket with custom code `4004` (`MATCH_NOT_FOUND`).
- `since` (optional integer `>= 0`, default `latestSeq` for brand-new tabs OR `0` if explicitly passed as `?since=0`):
  - Wait: if a client omits `since`, send `connected` + current snapshot (no unsolicited flood of historical balls).
  - If a client provides `since=<N>` (even `since=0`), replay **every ball with `seq > N`** strictly in ascending `seq` order, send `replay_complete`, then seamlessly stream live balls (`seq > lastSentSeq`).
  - Clients using TanStack Query hydrate initial match/chat/leaderboard state via HTTP, then apply WS events monotonically by `seq`; `replayed: true` messages suppress celebratory animations (see [MOTION_DESIGN.md](./MOTION_DESIGN.md)).
- `token` (optional): JWT for user-scoped metadata (never required to receive public match balls).

### 4.2 Server → Client Messages

**1. `connected`**
```json
{
  "type": "connected",
  "matchId": "demo",
  "currentCycle": 1,
  "latestSeq": 42,
  "replayingFrom": 39,
  "serverTime": "2026-12-26T00:05:10.000Z"
}
```

**2. `ball` (REQUIRED CONTRACT: `"type": "ball"` and increasing integer `"seq"`)**
```json
{
  "type": "ball",
  "matchId": "demo",
  "cycle": 1,
  "seq": 43,
  "replayed": false,
  "ball": {
    "seq": 43,
    "cycle": 1,
    "innings": 1,
    "over": 7,
    "ballInOver": 5,
    "overLabel": "6.5",
    "runsBat": 6,
    "runsExtras": 0,
    "runsTotal": 6,
    "extraType": "NONE",
    "isLegal": true,
    "isWicket": false,
    "wicketType": null,
    "eventCode": "6",
    "striker": { "id": "p_1", "name": "R. Sharma" },
    "nonStriker": { "id": "p_2", "name": "V. Kohli" },
    "bowler": { "id": "p_12", "name": "P. Cummins" },
    "commentary": null,
    "commentaryStatus": "PENDING",
    "createdAt": "2026-12-26T00:05:12.500Z"
  },
  "scorecard": {
    "inningsNumber": 1,
    "battingTeam": "IND",
    "bowlingTeam": "AUS",
    "runs": 60,
    "wickets": 1,
    "legalBalls": 41,
    "overs": "6.5",
    "runRate": 8.78,
    "extras": 3,
    "targetRuns": null
  }
}
```

**3. `commentary` (async M6a enrichment; never blocks `ball`)**
```json
{
  "type": "commentary",
  "matchId": "demo",
  "cycle": 1,
  "seq": 43,
  "commentary": "Launched high over long-on for a towering maximum!",
  "source": "GEMINI"
}
```

**4. `replay_complete`**
```json
{
  "type": "replay_complete",
  "matchId": "demo",
  "lastReplayedSeq": 42,
  "count": 4
}
```

**5. `prediction_update`**
```json
{
  "type": "prediction_update",
  "matchId": "demo",
  "cycle": 1,
  "innings": 1,
  "over": 7,
  "status": "SCORED",
  "actualRuns": 12,
  "actualBucket": "11+"
}
```

**6. `leaderboard`**
```json
{
  "type": "leaderboard",
  "matchId": "demo",
  "cycle": 1,
  "leaderboard": [
    { "rank": 1, "userId": "usr_clx...", "name": "Aarav Sharma", "points": 23, "exactHits": 2, "adjacentHits": 1 }
  ]
}
```

**7. `chat`**
```json
{
  "type": "chat",
  "matchId": "demo",
  "message": {
    "id": "msg_clx...",
    "userId": "usr_clx...",
    "userName": "Aarav Sharma",
    "text": "What a shot through covers!",
    "createdAt": "2026-12-26T00:05:15.000Z"
  }
}
```

**8. `innings_summary` (G2)**
```json
{
  "type": "innings_summary",
  "matchId": "demo",
  "cycle": 1,
  "innings": 1,
  "summaryText": "India finished on 178/6 in 20.0 overs powered by disciplined middle-over hitting.",
  "highlights": [
    "R. Sharma top-scored with 64 off 41 balls (7 fours, 3 sixes).",
    "P. Cummins took 3/29 in 4.0 overs to curb the death-over surge.",
    "Over 18 produced 19 runs, shifting momentum firmly to India."
  ]
}
```

**9. `match_reset` (Demo Loop)**
```json
{
  "type": "match_reset",
  "matchId": "demo",
  "newCycle": 2,
  "startSeq": 241,
  "scorecard": {
    "inningsNumber": 1,
    "battingTeam": "IND",
    "bowlingTeam": "AUS",
    "runs": 0,
    "wickets": 0,
    "legalBalls": 0,
    "overs": "0.0",
    "runRate": 0,
    "extras": 0,
    "targetRuns": null
  }
}
```

**10. `pong` / `error`**
```json
{ "type": "pong", "ts": 1766700000000 }
{ "type": "error", "code": "SLOW_CONSUMER", "message": "Reconnect with since=<lastSeq>" }
```

### 4.3 Client → Server Messages
- `{ "type": "ping" }` → server replies `{ "type": "pong", "ts": ... }`
- `{ "type": "resync", "since": 42 }` → triggers server-side replay for missed `seq > 42`

### 4.4 Close Codes
| Code | Meaning |
|---|---|
| `1000` | Normal client close |
| `1013` | Backpressure / slow consumer — client should reconnect with `?since=<lastSeq>` |
| `4000` | Invalid query params (`matchId` missing or non-numeric `since`) |
| `4004` | `matchId` not found |
