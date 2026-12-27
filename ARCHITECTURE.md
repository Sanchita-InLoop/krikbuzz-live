# Krikbuzz Live — Architecture

This document describes the system architecture, database schema, core real-time flows, design trade-offs, and scaling path for Krikbuzz Live.

## 1. System Architecture Diagram

```text
+-----------------------------------------------------------------------+
|                     React 18 + Vite + Tailwind v4                     |
|                        (Hosted on Vercel)                             |
|                                                                       |
|  Scoreboard · BallFeed · PredictionsPanel · LeaderboardPanel          |
|  ChatPanel · AskMatchPanel · AuthModal · useMatchSocket (lastSeqRef)  |
+-----------------------------+----------------------+------------------+
                              |                      |
       REST (HTTPS + JWT)     |                      |  WSS /ws?matchId=<id>&since=<seq>
       fetch() via lib/api.js |                      |  Auto-reconnect w/ backoff (1s–8s)
                              v                      v
+-----------------------------------------------------------------------+
|               Express HTTP Server + ws WebSocket Hub                  |
|                    (Node.js 22 · Hosted on Render)                    |
|                                                                       |
|  HTTP Routes (server.js)              WebSocket Hub (wsHub.js)        |
|  ├── GET  /api/health                 ├── WebSocketServer             |
|  ├── /api/auth (signup, login)        │     (noServer: true)          |
|  ├── /api/matches                     ├── Manual HTTP upgrade on /ws  |
|  │     ├── GET  / & /:id              ├── Room map:                   |
|  │     ├── GET  /:id/balls?since=     │     Map<matchId, Set<ws>>     |
|  │     ├── POST /:id/simulate (admin) ├── Synchronous SQLite replay   |
|  │     └── POST /:id/ask              │     before room subscribe     |
|  ├── /api/matches/:id/predictions     ├── lastSentSeq dedupe guard    |
|  ├── /api/matches/:id/leaderboard     └── 30s ping/pong heartbeat     |
|  └── /api/matches/:id/chat                                            |
|        (rate limit 5/10s + mod)       Ball Simulator (simulator.js)   |
|                                       └── 3s interval for "demo"      |
+------------------------+------------------------------+---------------+
                         |                              |
   Sync R/W (in-process) |                              |  Async HTTPS (with timeout)
                         v                              v
+------------------------------------+  +-------------------------------+
|    SQLite via better-sqlite3       |  |   Gemini AI (@google/genai)   |
|    (WAL mode · foreign_keys = ON)  |  |   Default: gemini-2.5-flash   |
|                                    |  |                               |
|  Tables:                           |  |  ├── Ball commentary (4.5s)   |
|  ├── users                         |  |  ├── Chat moderation (3.5s)   |
|  ├── matches                       |  |  └── Ask the Match (6.0s)     |
|  ├── balls                         |  |                               |
|  ├── predictions                   |  |  Automatic deterministic /    |
|  └── chat_messages                 |  |  template fallbacks if key is |
|                                    |  |  missing, times out, or fails |
+------------------------------------+  +-------------------------------+
```

---

## 2. Data Model

Database initialization lives in `backend/src/db.js`. SQLite runs with `PRAGMA journal_mode = WAL` for concurrent reads alongside writes and `PRAGMA foreign_keys = ON` for referential integrity.

### Tables & Constraints

| Table | Key Columns | Constraints & Foreign Keys |
| --- | --- | --- |
| `users` | `id` (PK), `email`, `password_hash`, `name`, `role`, `created_at` | `email TEXT NOT NULL UNIQUE`; `role CHECK (role IN ('fan', 'admin'))` (default `'fan'`) |
| `matches` | `id` (TEXT PK), `title`, `team_a`, `team_b`, `status`, `current_innings`, `created_at` | `status` defaults to `'live'`; `current_innings` defaults to `1` |
| `balls` | `id` (PK), `match_id`, `seq`, `innings`, `"over"`, `ball`, `runs`, `extras`, `extra_type`, `is_legal`, `is_wicket`, `batsman`, `bowler`, `commentary`, `created_at` | `UNIQUE (match_id, seq)`; `FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE` |
| `predictions` | `id` (PK), `match_id`, `user_id`, `innings`, `"over"`, `bucket`, `points`, `created_at` | `bucket CHECK (bucket IN ('0-5', '6-10', '11+'))`; `UNIQUE (match_id, user_id, innings, "over")`; FKs to `matches(id)` and `users(id)` (`ON DELETE CASCADE`) |
| `chat_messages` | `id` (PK), `match_id`, `user_id`, `user_name`, `text`, `created_at` | FKs to `matches(id)` and `users(id)` (`ON DELETE CASCADE`) |

### Indexes

```sql
CREATE INDEX IF NOT EXISTS idx_balls_match_seq
  ON balls (match_id, seq);

CREATE INDEX IF NOT EXISTS idx_balls_match_innings_over
  ON balls (match_id, innings, "over");

CREATE INDEX IF NOT EXISTS idx_predictions_match_innings_over
  ON predictions (match_id, innings, "over");

CREATE INDEX IF NOT EXISTS idx_chat_match_id
  ON chat_messages (match_id, id);
```

- `idx_balls_match_seq` backs fast `since=<seq>` replay queries and `MAX(seq)` lookups.
- `idx_balls_match_innings_over` backs over-lock checks and per-over run aggregation during scoring.
- `idx_predictions_match_innings_over` backs auto-scoring lookup of unscored predictions (`points IS NULL`) when an over finishes.
- `idx_chat_match_id` backs paginated recent-message queries ordered by `id DESC`.

On startup, `db.js` idempotently seeds the `demo` match (`India vs Australia`) and the default admin account (`ADMIN_EMAIL` / `ADMIN_PASSWORD`, falling back to `admin@krikbuzz.live` / `admin123`).

---

## 3. Core Flows

### 3.1 Gapless WebSocket Reconnect Replay

1. **Client Sequence Tracking**: `frontend/src/hooks/useMatchSocket.js` tracks the highest delivered ball sequence number in `lastSeqRef`. Whenever the socket disconnects, it reconnects with exponential backoff (`min(1000 * 2^(attempt-1), 8000)` ms) to `/ws?matchId=<id>&since=<lastSeqRef.current>`.
2. **Manual Upgrade Validation**: `backend/src/services/wsHub.js` creates `new WebSocketServer({ noServer: true })` and attaches to the HTTP server's `upgrade` event. Non-`/ws` paths are destroyed; unknown `matchId` values receive `HTTP/1.1 404 Not Found`.
3. **Atomic Replay-Before-Subscribe**: On upgrade completion, the hub initializes `ws.lastSentSeq = since` and **synchronously** executes:
   ```sql
   SELECT ... FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC
   ```
   Each missed ball is sent immediately and `ws.lastSentSeq` advances to that ball's `seq`. Because `better-sqlite3` runs synchronously on Node's single event loop thread, no live ball broadcast can interleave between the replay query and adding `ws` to the live room (`rooms.get(matchId).add(ws)`).
4. **Duplicate Guard**: During live fan-out, `broadcastBall` checks `if (payload.seq <= client.lastSentSeq) continue;` before sending and updates `client.lastSentSeq = payload.seq` afterward. This prevents duplicate delivery even across boundary conditions.
5. **Initial Snapshot**: Immediately after joining the room, the server sends the latest computed `scoreboard` message so the UI stays consistent. A 30-second ping/pong heartbeat terminates stale sockets.

### 3.2 Over Prediction Locking & Auto-Scoring

1. **Submission & Validation (`POST /api/matches/:id/predictions`)**: Requires a valid JWT. Validates positive integer `innings` and `over`, and restricts `bucket` to `'0-5'`, `'6-10'`, or `'11+'`.
2. **Lock Check (`400`)**: Queries `balls` for any row matching `(match_id, innings, "over")`. Once the first ball of an over is recorded (legal or extra), further predictions for that over are rejected with HTTP `400`.
3. **One Prediction per Fan per Over (`409`)**: Enforced both by a pre-insert lookup and the database constraint `UNIQUE (match_id, user_id, innings, "over")` (catching `SQLITE_CONSTRAINT_UNIQUE`), returning HTTP `409`.
4. **Auto-Scoring Inside `simulateTx`**: When a simulated ball either completes an over (`is_legal === 1 && newLegalBalls % 6 === 0`) or ends the innings (10 wickets, `MAX_OVERS_PER_INNINGS` reached, or chase completed), `scoreCompletedOver` runs in the same SQLite transaction:
   - Sums `runs + extras` for that `(match_id, innings, "over")`.
   - Maps the total to `actualBucket` (`0-5`, `6-10`, or `11+`).
   - Updates every prediction with `points IS NULL`:
     - **10 points** — exact bucket match
     - **3 points** — adjacent bucket (`|index(pred) - index(actual)| === 1`, e.g., `0-5` vs `6-10` or `6-10` vs `11+`)
     - **0 points** — miss (`0-5` vs `11+`)
5. **Live Broadcast & Leaderboard**: After the transaction commits, if any predictions were scored, the hub emits a `prediction_scored` WebSocket event so clients refresh predictions and `GET /api/matches/:id/leaderboard` (ranked by `total_points DESC, exact_hits DESC, predictions_count DESC, u.id ASC`).

### 3.3 Non-Blocking AI Commentary, Moderation & Grounded "Ask the Match"

All AI features live in `backend/src/services/ai.js` using `@google/genai` (`DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash'`, `temperature: 0.2`) with explicit timeouts and safe deterministic fallbacks when `GEMINI_API_KEY` is absent, rate-limited, or errors.

- **Non-Blocking Ball Commentary**:
  - `simulateNextBall` commits the ball to SQLite and immediately broadcasts `ball` and `scoreboard` over WebSocket so fan latency stays well under 1 second.
  - Only after broadcast does it fire `void attachCommentaryAsync(ball)` (never awaited on the hot path).
  - Gemini receives only the single-ball `BALL_JSON` with a system instruction forbidding invented shot types, speeds, dismissal details, or totals (4.5s timeout). On failure or missing key, `buildTemplateCommentary(ball)` generates a deterministic one-liner.
  - The commentary line is persisted (`UPDATE balls SET commentary = ? WHERE id = ?`) and pushed to the room as a `{ type: 'commentary', matchId, ballId, seq, commentary }` event.
- **Chat Moderation & Rate Limiting (`POST /api/matches/:id/chat`)**:
  - Sliding-window per-user rate limit (`5` requests / `10s`) runs **first** so spam cannot burn AI quota (returns HTTP `429` with `retry_after_ms`).
  - Deterministic regex guardrails (`TOXIC_PATTERNS`) run next for zero-latency blocking of slurs, profanity, threats, and spam.
  - Clean messages then pass to Gemini (`3.5s` timeout) returning `ALLOW` or `BLOCK: <reason>`. Blocked messages return HTTP `422`. If Gemini is unavailable, moderation falls back to the keyword guardrail result.
- **Grounded "Ask the Match" (`POST /api/matches/:id/ask`)**:
  - `computeMatchStats(matchId)` deterministically computes a compact JSON snapshot directly from SQLite: match metadata, live scoreboard, `total_balls_recorded`, `top_scorer`, `top_wicket_taker`, top-6 batting/bowling summaries, `extras_breakdown`, `boundaries`, and the last 6 balls.
  - Only that `MATCH_DATA` JSON is sent to Gemini (`6.0s` timeout) with strict system instructions prohibiting outside cricket knowledge, guesses, or speculation, and requiring a polite refusal when the stored data cannot answer the question.
  - If Gemini is unset or times out, `buildDeterministicAnswer(stats, question)` explicitly refuses out-of-scope topics (weather, pitch, toss, venue, odds, career stats, predictions) and answers supported match-stat queries directly from the computed JSON.

---

## 4. Key Trade-offs

| Decision | Chosen Approach | Alternative | Trade-off Summary |
| --- | --- | --- | --- |
| **Database** | SQLite (`better-sqlite3`, WAL mode) | PostgreSQL | **Pros:** Zero external infrastructure, single-file deployment, synchronous API guarantees atomic replay-before-subscribe on the event loop, sub-millisecond local reads. **Cons:** Single-writer ceiling, tied to one container's disk (ephemeral unless mounted), no built-in horizontal scaling or replication. |
| **WebSocket Fan-out** | Single-node in-memory hub (`Map<matchId, Set<ws>>`) | Redis Pub/Sub + stateless WS nodes | **Pros:** Minimal latency (single JSON serialization per broadcast), zero network hops or broker cost, simple room lifecycle. **Cons:** Clients are pinned to one Node process; restarts drop all sockets (mitigated by `since=<seq>` replay); cannot scale past one machine's RAM/CPU/FD limits. |
| **Chat Rate Limiting** | In-memory sliding window (`Map<userId, number[]>`, `5/10s`) | Redis-backed distributed limiter | **Pros:** Zero latency, no external store required, works cleanly in single-node deployments and contract tests. **Cons:** State resets on server restart, grows unbounded without periodic pruning for inactive users, and does not enforce global limits across multiple backend replicas. |

---

## 5. Scaling to 100,000 Concurrent Fans

### What Breaks First

1. **Single-Node WebSocket Process (memory, file descriptors, broadcast loop)**: 100k concurrent TLS/WS connections exceed a single Render instance's memory, OS FD limits, and single-threaded `for (const client of room)` serialization/send loop (causing tail-latency spikes and dropped heartbeats).
2. **SQLite Single-Writer & Ephemeral Storage**: High concurrent chat/prediction writes contend on SQLite's single writer lock, and container restarts on ephemeral filesystems risk losing persisted match state.
3. **In-Process State (Simulator & Rate Limiter)**: Running multiple instances without coordination would duplicate the 3s ball simulator and split per-user rate-limit counters (`5/10s` becomes `5 * N` per 10s).
4. **Uncached Read-Heavy Endpoints**: Reconnect bursts (e.g., after a wicket or deploy) hammering `/api/matches`, `/balls?since=0`, and `/leaderboard` would saturate the database.
5. **Synchronous/Direct AI Calls**: High fan chat or `/ask` volume would hit Gemini rate limits and latency budgets unless buffered, cached, and rate-limited.

### Migration Path

```text
                       +---------------------+
                       |   CDN / Edge Cache  |
                       | (/matches, /balls,  |
                       |  /leaderboard TTL)  |
                       +----------+----------+
                                  |
                       +----------v----------+
                       |   Load Balancer     |
                       |  (HTTP + WSS L4/L7) |
                       +----------+----------+
                                  |
         +------------------------+------------------------+
         |                        |                        |
+--------v--------+      +--------v--------+      +--------v--------+
| WS Gateway #1   |      | WS Gateway #2   | ...  | WS Gateway #N   |
| (stateless)     |      | (stateless)     |      | (stateless)     |
+--------+--------+      +--------+--------+      +--------+--------+
         \                        |                        /
          \                       |                       /
           +----------------------+----------------------+
                                  |
                  +---------------v---------------+
                  |     Redis Cluster             |
                  |  - Pub/Sub (match:<id> fanout)|
                  |  - Distributed rate limiter   |
                  |  - Short-TTL ball ring buffer |
                  +---------------+---------------+
                                  |
     +----------------------------+----------------------------+
     |                            |                            |
+----v-----+            +---------v---------+           +------v------+
| Simulator|            | REST API Replicas |           | Async Queue |
| / Ingest |            | (stateless)       |           | (AI workers)|
| (single  |            +---------+---------+           +------+------+
|  leader) |                      |                            |
+----+-----+                      |                            |
     |                    +-------v-------+                    |
     +------------------->|   PgBouncer   |<-------------------+
                          +-------+-------+
                                  |
                    +-------------v-------------+
                    | PostgreSQL (Primary +     |
                    | Read Replicas)            |
                    +---------------------------+
```

1. **Stateless WebSocket Gateways + Redis Pub/Sub (or NATS/Kafka)**: Horizontally scale WS servers (e.g., 10–20 nodes holding 5k–10k sockets each). Isolate match simulation/ingestion in a single leader worker that writes to Postgres and publishes sequenced events (`seq`) to `match:<id>`. Gateways subscribe and fan out locally. Replace the sync SQLite replay step with an explicit buffer-before-subscribe handshake backed by a Redis sorted set/stream (for recent balls) and Postgres read replicas (for older history), keeping the `lastSentSeq` dedupe guard.
2. **PostgreSQL + PgBouncer + Read Replicas**: Migrate the schema as-is (constraints and indexes translate directly). Route writes (balls, predictions, chat) through PgBouncer to the primary and serve replay history, `/leaderboard`, and match stats from read replicas. Consider materialized/incremental scoreboard and leaderboard projections in Redis so reads do not rescan `balls` or `predictions`.
3. **Distributed Rate Limiting & Caching in Redis**: Move the `5/10s` sliding-window limiter to Redis atomic Lua scripts/sorted sets shared across all API replicas (and add IP/global limits for `/ask` and `/ws` upgrades).
4. **CDN / Edge Caching**: Cache read-heavy endpoints (`GET /api/matches`, `GET /api/matches/:id/leaderboard`, and immutable historical ball pages) at the CDN with short TTLs (`1–5s`) or stale-while-revalidate to absorb reconnect storms.
5. **Decoupled AI Workers & Answer Caching**: Push commentary generation and optional async moderation through a job queue with bounded concurrency and circuit breakers; cache common `/ask` responses briefly per `(matchId, lastSeq, normalizedQuestion)` to cut Gemini cost and latency.
