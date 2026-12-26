# 🏏 Krikbuzz Live

A real-time, mobile-first cricket match centre powered by WebSockets, Redis Pub/Sub, PostgreSQL, and Gemini AI.

Built to deliver **sub-second score updates**, **zero-gap reconnect replay**, **over predictions with live leaderboards**, **AI-moderated fan chat**, and **grounded match Q&A**.

---

## ✨ Key Features

- **Auth & Roles (`M1`):** JWT Bearer auth with server-side `fan` and `admin` role enforcement.
- **Sequenced Live Feed (`M2`):** Always-live `demo` ball simulator (~1 delivery every 3 seconds). Every ball is stored with a strictly monotonic `seq` integer; scoreboard computes legal overs, runs, wickets, and run rate accurately.
- **Realtime & Reconnect Replay (`M3`):** WebSocket hub (`/ws?matchId=<id>&since=<seq>`) fans out balls in `< 1s` and replays every missed ball in order before resuming live events.
- **Over Predictions & Leaderboard (`M4`):** Predict `0-5`, `6-10`, or `11+` runs before an over starts. Auto-locks at over start, enforces one prediction per fan per over, scores `10` pts (exact) / `3` pts (adjacent).
- **Fan Chat (`M5`):** Realtime chat protected by a `5 messages / 10s` sliding-window rate limit (`429`) and AI abuse moderation (`422`).
- **Grounded AI (`M6`):**
  - Non-blocking one-line commentary generated asynchronously per ball.
  - **Ask the Match** answers strictly from verified database stats—refuses questions the data cannot answer.
- **Horizontal Scaling (`G1`):** Redis Pub/Sub bridges WebSocket broadcasts across multiple backend instances.

---

## 🏗️ Architecture Snapshot

```text
Ball Simulator ──▶ Match Engine ──▶ PostgreSQL (monotonic seq, balls, predictions, chat)
                        │
                        ├──▶ Redis Pub/Sub (match:<id>) ──▶ WS Hub Instances ──▶ Mobile Clients
                        │
                        └──▶ Async Gemini Worker ──▶ DB update ──▶ WS commentary event
```

For full UML diagrams (Use Case, Sequence, Component, ER/Class) and the phase-by-phase build plan, see [`ARCHITECTURE_AND_DEV_GUIDE.md`](./ARCHITECTURE_AND_DEV_GUIDE.md).

---

## 🚀 Quick Start (Local Development)

### Prerequisites
- Node.js `>= 20`
- Docker & Docker Compose (for PostgreSQL & Redis)
- A Gemini API key (or compatible LLM key)

### 1. Clone & Configure Environment
```bash
git clone <your-repo-url>
cd krikbuzz-live
cp .env.example .env
```

Example `.env`:
```env
PORT=4000
DATABASE_URL=postgres://postgres:postgres@localhost:5432/krikbuzz
REDIS_URL=redis://localhost:6379
JWT_SECRET=replace-with-a-strong-secret
GEMINI_API_KEY=your-gemini-api-key
```

### 2. Start PostgreSQL & Redis
```bash
docker compose up -d
```

### 3. Install & Run Backend
```bash
cd backend
npm install
npm run migrate
npm run dev
```

### 4. Install & Run Frontend
```bash
cd ../frontend
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) on your browser (or mobile viewport) to watch the live `demo` match.

---

## 📡 API & WebSocket Contract

| Method & Path | Auth | Description |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Returns `{ "status": "ok" }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` |
| `POST /api/auth/login` | Public | `{ email, password }` → `{ token, user }` |
| `GET /api/matches` | Public | Lists matches including always-live `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Returns `{ balls: [...] }` strictly after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Public/Optional | Replays missed balls in order, then streams `{ type: "ball", seq, ... }` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`) |
| `GET /api/matches/:id/leaderboard` | Public | Returns ranked prediction scores |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` (`429` rate limit, `422` abusive) |
| `POST /api/matches/:id/ask` | Public/Bearer | `{ question }` → `{ answer: "..." }` |
| `POST /api/matches/:id/simulate` | Bearer (`admin`) | Admin-only simulator control |

---

## 🧪 Running Tests

```bash
# Unit & API contract tests
npm test

# 50-client WebSocket fan-out (< 1s) & reconnect replay test
npm run test:ws-load
```

---

## 📄 License

MIT