# Krikbuzz Live

Real-time cricket match centre featuring live ball-by-ball WebSocket streaming, gapless reconnect replay, over predictions & leaderboard, rate-limited & AI-moderated fan chat, non-blocking AI commentary, and a grounded "Ask the Match" analyst.

## Live Demo
- **Frontend:** https://krikbuzz-live-two-lovat.vercel.app
- **Backend API:** https://krikbuzz-live-1-9ax2.onrender.com
- **Health Check:** https://krikbuzz-live-1-9ax2.onrender.com/api/health
- **WebSocket:** `wss://krikbuzz-live-1-9ax2.onrender.com/ws?matchId=demo&since=0`

## Architecture Overview

```text
React + Vite + Tailwind Frontend (/frontend)
        │  REST (fetch + JWT)        WebSocket (/ws?matchId=demo&since=<lastSeq>)
        ▼                                      ▼
Express HTTP Server + ws WebSocketServer (noServer: true) (/backend)
  ├── Background Ball Simulator (3s interval for "demo", strictly increasing seq)
  ├── SQLite (better-sqlite3, WAL mode, FK enforcement)
  │     users, matches, balls, predictions, chat_messages
  └── AI Service (@google/genai + deterministic/template fallbacks)
        ├── Non-blocking 1-line ball commentary
        ├── Chat moderation (keyword pre-check + Gemini)
        └── Grounded "Ask the Match" Q&A (SQL/JS stats JSON only)
```

### API Contract Summary

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | Public | Creates a `'fan'` account and returns `{ token, user }` |
| `POST` | `/api/auth/login` | Public | Authenticates user and returns `{ token, user }` |
| `GET` | `/api/matches` | Public | Lists matches with live computed scoreboard summary |
| `GET` | `/api/matches/:id` | Public | Single match and live scoreboard summary |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Returns `{ balls }` with `seq > since` ordered by `seq ASC` |
| `POST` | `/api/matches/:id/simulate` | Admin | Immediately simulates & broadcasts the next ball (optional custom payload) |
| `POST` | `/api/matches/:id/predictions` | Auth | Submits `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`). Locks once over starts (`400`); 1 per fan per over (`409`) |
| `GET` | `/api/matches/:id/predictions/me` | Auth | Returns the signed-in user's predictions for the match |
| `GET` | `/api/matches/:id/leaderboard` | Public | Returns ranked fans by total prediction points (`10` exact, `3` adjacent, `0` miss) |
| `GET` | `/api/matches/:id/chat` | Public | Returns recent fan chat messages |
| `POST` | `/api/matches/:id/chat` | Auth | Sends `{ text }`. Rate limit `5/10s` (`429`); moderation block (`422`) |
| `POST` | `/api/matches/:id/ask` | Public | Grounded Q&A accepting `{ question }` → returns `{ answer }` |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Replays missed balls (`seq > since`), subscribes to live room, streams `ball`, `commentary`, `scoreboard`, `chat`, and `prediction_scored` events |

## Local Setup

### Prerequisites
- Node.js 20 or 22 LTS (avoid Node 26 due to better-sqlite3 native binary compatibility)
- npm

### 1. Backend (`/backend`)

```bash
cd backend
npm install
cp .env.example .env
npm start
```

Environment variables (`backend/.env`):
- `PORT` (default: `4000`)
- `JWT_SECRET` (default: `dev-secret-change-in-production` — change in production)
- `DB_PATH` (default: `./krikbuzz.db`)
- `GEMINI_API_KEY` (optional — enables live Gemini commentary, moderation, and Q&A; safe deterministic/template fallbacks activate automatically when unset or if the API fails)

#### Demo Admin Credentials
On startup, the backend seeds an admin user automatically (if not already present):
- **Email:** `admin@krikbuzz.live`
- **Password:** `admin123`
- **Role:** `admin`

Use this account to test `POST /api/matches/demo/simulate` or the **Bowl next ball** button in the UI.

### 2. Frontend (`/frontend`)

```bash
cd frontend
npm install
npm run dev
```

Vite runs on `http://localhost:5173` and proxies `/api` and `/ws` directly to `http://localhost:4000`.
For a production build:

```bash
cd frontend
npm run build
```

### 3. Tests

```bash
cd backend
npm test
```

Runs `backend/tests/contract.test.js`, covering health checks, signup/login & server-side RBAC (`403` vs `200`), scoreboard legal-over counting (excluding wides/no-balls), `since=<seq>` delta replay, prediction locking (`400`), duplicate prevention (`409`), auto-scoring & leaderboard, chat moderation (`422`) & rate limit (`429`), grounded `/ask` answers & refusals, and a **50-client simultaneous WebSocket broadcast test** (< 1s latency, strictly increasing `seq`).

## Architecture Walkthrough Answers

1. **How does a reconnecting fan get missed balls?**
   The frontend tracks `lastSeq` in a ref and automatically reconnects to `/ws?matchId=demo&since=<lastSeq>`. On connection, the server synchronously queries SQLite (`SELECT ... WHERE match_id = ? AND seq > ? ORDER BY seq ASC`), sends every missed ball with integer `seq`, and **only after** replay completes subscribes the socket to the live room broadcast (plus guards against sending any `seq <= client.lastSentSeq`). No ball is skipped or duplicated.

2. **How are AI hallucinations prevented?**
   The backend computes every match stat deterministically in SQL/JS first (score, wickets, legal overs, run rate, extras, boundaries, top scorer, top wicket-taker, recent balls). Only that structured JSON payload is passed to Gemini with strict system instructions forbidding invented numbers, outside knowledge, or speculation, and instructing it to refuse questions the stored data cannot answer. Both commentary and Q&A include deterministic template fallbacks when `GEMINI_API_KEY` is missing or unavailable.

3. **What breaks first at 100,000 concurrent fans?**
   Single-node WebSocket memory/file descriptors and single-writer SQLite throughput (plus in-memory per-process chat rate-limiting state). At that scale, migrate to horizontally scaled stateless WebSocket gateways coordinated via **Redis Pub/Sub** (or Kafka/NATS) for fan-out, **PostgreSQL** with read replicas (or PgBouncer) for writes and queries, Redis-backed distributed rate limiting, and CDN/edge caching for read-heavy endpoints like `/leaderboard` and initial ball snapshots.
