# Krikbuzz Live

A real-time, mobile-first cricket match centre built with **Express 5 (ES6 JavaScript)**, **MongoDB**, **Native WebSockets (`ws`)**, **Redis Pub/Sub** *(with automatic in-memory fallback)*, **Next.js 16 (JavaScript/JSX)**, and **Gemini AI (`gemini-3.5-flash-lite`)**.

Delivers **sub-second live score updates**, **zero-gap reconnect replay**, **over predictions with auto-scoring & live leaderboards**, **rate-limited & moderated fan chat**, and **grounded match Q&A**.

---

## Key Features

- **Auth & Roles (`M1`):** JWT Bearer auth with server-side `fan` and `admin` role enforcement (`role` is always forced to `fan` on signup; `POST /simulate` is `admin`-only).
- **Sequenced Live Feed (`M2`):** Always-live `demo` ball simulator (~1 delivery every 3 seconds). Every ball receives a strictly monotonic `seq` via atomic MongoDB `$inc`; scorecard calculates legal overs, extras (`WD`, `NB`, `B`, `LB`), batters, bowlers, run rate, target, and match result deterministically.
- **Realtime & Reconnect Replay (`M3`):** Native WebSocket hub (`/ws?matchId=<id>&since=<seq>`) fans out deliveries in **`< 50ms`** (verified at 50 concurrent clients) using a **subscribe-first buffer-while-replaying** controller for zero gaps and zero duplicates. Non-ball events (`commentary`, `chat`, `innings_summary`) are never dropped by `seq` dedup.
- **Over Predictions & Leaderboard (`M4`):** Predict `0-5`, `6-10`, or `11+` runs before an over begins. Auto-locks when the over starts, enforces one pick per fan per over per epoch (`409`), and auto-scores on the 6th legal ball (`10` exact / `3` adjacent / `0` miss).
- **Moderated Fan Chat (`M5`):** Realtime WS chat protected by a `5 messages / 10s` sliding-window rate limit (`429`) and rule + Gemini abuse moderation (`422`).
- **Grounded AI (`M6` + `G2`):**
  - Non-blocking async ball commentary persisted to MongoDB and pushed over WS.
  - **Ask the Match** answers strictly from computed `MATCH_FACTS` JSON and refuses off-topic or prompt-injection queries.
  - **Innings Summary (`G2`)** generates 3 verified highlight bullets when an innings ends.
  - Automatic deterministic local fallbacks if `GEMINI_API_KEY` is omitted.
- **Horizontal Scaling (`G1`):** Redis Pub/Sub (`match:<id>`) and Redis Sorted Set rate limiting bridge multiple backend instances, with automatic in-memory fallback when Redis is absent locally.
- **Interactive UI Extras:** Light, solid-color futuristic theme featuring an interactive **Wagon Wheel** (flying bails on wickets), **22-Yard Pitch** corridor, **Match Toss Coin**, **Test Drop → Reconnect & Replay** button, full expandable scorecard, **offline scorecard cache**, **PWA manifest**, opt-in **wicket browser alerts**, and **voice input** for Ask AI.

---

## Architecture Snapshot

```text
Ball Simulator ──▶ Match Engine ──▶ MongoDB (atomic last_seq, balls, predictions, chat, users)
                        │
                        ├──▶ Redis Pub/Sub / Memory Bus (match:<id>) ──▶ WS Hub ──▶ Next.js Clients
                        │
                        └──▶ Async Gemini Worker (gemini-3.5-flash-lite) ──▶ DB patch ──▶ WS commentary
```

- Architecture & UML diagrams: [`krikbuzz_live_architecture_development_guide.md`](./krikbuzz_live_architecture_development_guide.md)
- Production deployment (Render + Vercel + Docker): [`DEPLOYMENT.md`](./DEPLOYMENT.md)

---

## Quick Start (Local Development)

### Prerequisites
- Node.js `>= 20`
- MongoDB `>= 6` running locally (or MongoDB Atlas URI)
- Optional: Redis `>= 7` (for multi-instance Pub/Sub & rate limiting)
- Optional: Gemini API key (`gemini-3.5-flash-lite`)

### 1. Configure Environment
```bash
cp .env.example .env
# Edit .env with MONGODB_URI, strong JWT_SECRET, ADMIN_PASSWORD, and GEMINI_API_KEY
```

For `Frontend/`, create `Frontend/.env.local`:
```env
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_WS_URL=ws://localhost:4000/ws
```

### 2. Optional: Start MongoDB & Redis with Docker
```bash
docker compose up -d
```

### 3. Install, Migrate Indexes, Seed & Run Backend
```bash
cd Backend
npm install
npm run migrate
npm run seed
npm run dev
```

Default local admin seed: `admin@krikbuzz.live` / `ChangeMeAdmin123!` *(change in `.env` for production)*.

### 4. Install & Run Frontend
```bash
cd ../Frontend
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to watch the live `demo` match (`Mumbai Strikers vs Chennai Kings`). Backend API info is at [http://localhost:4000](http://localhost:4000).

---

## API & WebSocket Contract

| Method & Path | Auth | Description |
| :--- | :--- | :--- |
| `GET /` | Public | API info & endpoint directory |
| `GET /api/health` | Public | Returns `{ "status": "ok" }` |
| `GET /api/health/ready` | Public | MongoDB ping, Pub/Sub mode, and active WS client count |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (always `role: "fan"`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/auth/me` | Bearer | Current authenticated user profile |
| `GET /api/matches` | Public | Match list with live scorecard summaries |
| `GET /api/matches/external` | Public | Optional real-world live matches via CricketData.org (`CRICKET_API_KEY`) |
| `GET /api/matches/:id` | Public | Full match snapshot + latest 30 deliveries |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Deliveries strictly after `seq` ordered ascending |
| `POST /api/matches/:id/simulate` | Bearer (`admin`) | Generate `{ count }` (`1..50`) deliveries (`403` for `fan`) |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Zero-gap replay then live `ball`, `commentary`, `chat`, `leaderboard_updated`, `innings_summary` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`); `409` locked/duplicate |
| `GET /api/matches/:id/predictions/me` | Bearer | Logged-in fan's picks & `nextOpenOver` |
| `GET /api/matches/:id/leaderboard` | Public | Ranked prediction leaderboard |
| `GET /api/matches/:id/chat` | Public | Recent chat history (chronological) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` (`429` rate limit, `422` moderated) |
| `POST /api/matches/:id/ask` | Public / Bearer | `{ question }` → `{ answer, source, factsSnapshot }` (`429` rate limit) |
| `GET /api/matches/:id/summary` | Public | Latest 3-highlight AI innings summary (`G2`) |

---

## Testing & Verification

```bash
cd Backend

# 34 unit & integration tests across Phases 1–5 + external adapter
npm test

# 50-client WebSocket fan-out (< 1s) & zero-gap reconnect replay benchmark
npm run test:ws-load
```

---

## Project Structure

```text
krikbuzz-live/
├── Backend/                 # Express 5 + ES6 JS + MongoDB + ws + Redis Pub/Sub + Gemini
│   ├── src/
│   │   ├── config/          # Zod-validated env loader
│   │   ├── db/              # MongoDB client, index migration, idempotent seed
│   │   ├── lib/             # auth, errors, scorecard, predictions
│   │   ├── middleware/      # JWT/RBAC guards & error handler
│   │   ├── realtime/        # Pub/Sub adapter, WS hub, sliding-window rate limiter
│   │   ├── routes/          # health, auth, matches, predictions, chat, ai
│   │   └── services/        # matchEngine, moderation, matchAi
│   ├── scripts/             # 50-client WebSocket load & replay test
│   └── test/                # node:test suites (Phases 1–5)
├── Frontend/                # Next.js 16 App Router + JavaScript/JSX + Tailwind v4
│   └── src/
│       ├── app/             # layout, page, globals, manifest, icon
│       ├── components/      # MatchCentreShell, CricketPitchWidget, PredictPanel, ChatPanel, AskPanel, Auth
│       └── lib/             # config & REST API client
├── docker-compose.yml       # Local MongoDB + Redis
├── docker-compose.prod.yml  # Full-stack production Docker Compose
├── render.yaml              # Render Blueprint (Backend)
└── DEPLOYMENT.md            # Cloud & Docker deployment guide
```

---

## License

MIT
