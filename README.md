# Krikbuzz Live

A real-time, mobile-first cricket match centre delivering **sub-second live scores**, **zero-gap WebSocket reconnect replay**, **over predictions with auto-scoring & live leaderboards**, **rate-limited moderated fan chat**, and **grounded AI match Q&A**.

- **Live App (Vercel):** https://krikbuzz-live-seven-pi.vercel.app
- **Live API (Cloudflare Worker):** https://krikbuzz-live-backend.divyaattarde94.workers.dev
- **Live WebSocket:** `wss://krikbuzz-live-backend.divyaattarde94.workers.dev/ws`
- **Architecture & Trade-offs:** [`ARCHITECTURE.md`](./ARCHITECTURE.md)
- **Deployment Guide:** [`DEPLOYMENT.md`](./DEPLOYMENT.md)

---

## Tech Stack

| Layer | Production (Free Tier) | Local / Docker |
| :--- | :--- | :--- |
| **Frontend** | Next.js 16.5.3 (Turbopack, JS/JSX) + React 19 + Tailwind CSS v4 on **Vercel** | Same (`Frontend/`) |
| **Backend API & WS** | **Cloudflare Worker** (`Backend/src/worker.js`) + `esbuild` (`46 KB` raw / `15.2 KB` gzipped) | **Express 5** (ES6 modules, `Backend/src/server.js`) + `ws` |
| **Database** | **Cloudflare SQLite Durable Object** (`MatchHub`) with Hibernation WebSockets | **MongoDB** (`mongodb` driver, Atlas or local) |
| **Pub/Sub & Rate Limit** | Single-hub Durable Object broadcast + SQLite sliding-window `rate_limits` | **Redis** (`ioredis`) with automatic in-memory fallback |
| **Auth** | Web Crypto `PBKDF2-SHA256` (100k iterations) + `HS256` JWT | `bcryptjs` + `jsonwebtoken` |
| **AI** | Gemini (`gemini-3.5-flash-lite`) with deterministic grounded fallback | Same |

---

## Feature Status

| Feature | Status | Live Production Notes |
| :--- | :--- | :--- |
| **Auth & Roles (`M1`)** | Done | Public signup always assigns `role: "fan"`. `POST /simulate` is `admin`-only (`403` for `fan`). |
| **Sequenced Live Feed (`M2`)** | Done | Always-live `demo` simulator (~3s per ball, monotonic `seq`, `match_epoch` rollover, deterministic scorecard for `WD`/`NB`/`B`/`LB`). Worker simulator pauses when 0 WS clients are connected and idle > 2 min, then resumes on activity. |
| **Realtime WS & Zero-Gap Replay (`M3`)** | Done | `/ws?matchId=demo&since=<seq>` replays missed deliveries then streams live with client-side `localStorage` `lastSeq` dedup. Express 50-client test passed (`avg=34.9ms`, `max=39ms`, zero gaps/dupes). |
| **Over Predictions & Leaderboard (`M4`)** | Done | Pick `0-5`, `6-10`, or `11+` before an over starts; `409` on locked/duplicate; auto-scores on 6th legal ball (`10` exact / `3` adjacent / `0` miss). |
| **Moderated Fan Chat (`M5`)** | Done | `5 messages / 10s` sliding-window rate limit (`429`) + rule-based abuse filter (`422`). Gemini moderation layer activates automatically once `GEMINI_API_KEY` secret is set on Cloudflare. |
| **Grounded AI (`M6` + `G2`)** | Done (Fallback active live) | `POST /api/matches/demo/ask` computes `MATCH_FACTS` deterministically first and refuses off-topic/injection prompts. Live Worker currently serves `source: "grounded_local"` until `GEMINI_API_KEY` is added in Cloudflare secrets. `G2` 3-bullet innings summary and highlight-only async commentary use deterministic fallbacks when the key is unset or on `429` cooldown. |
| **Horizontal Scaling (`G1`)** | Done (Express) | Express supports multi-instance Redis Pub/Sub (`match:<id>`) and Redis Sorted Set rate limiting with automatic in-memory fallback. Production Worker coordinates fan-out inside a single Hibernation-enabled Durable Object. |
| **External Live Matches (Optional)** | Implemented | `GET /api/matches/external` integrates with CricketData.org; returns `configured: false` until optional `CRICKET_API_KEY` is set. |
| **Interactive UI & Bonus** | Done | Light solid-color futuristic theme, interactive Wagon Wheel (flying bails on `W`), 22-Yard Pitch corridor, Toss Coin, `Test Drop → Reconnect & Replay` button, expandable full scorecard, offline scorecard cache, PWA manifest & icon, opt-in wicket alerts, and voice input for Ask AI. |

---

## Test Logins & Reviewer Access

- **Fan account (works immediately on the live site and locally):** Open the live app, click **Sign in → Sign up**, and register any email/password. Public signup always creates a `fan` account (can predict overs, post in fan chat, ask grounded AI questions, and test WS reconnect replay).
- **Admin account (local development via `npm run seed`):**
  - **Email:** `admin@krikbuzz.live`
  - **Password:** `ChangeMeAdmin123!` *(default in `.env.example`; override with `ADMIN_PASSWORD` in `.env`)*
- **Admin account (live Cloudflare Worker):** Not auto-seeded with a public default password for security. Add `ADMIN_PASSWORD` as a **Secret** in Cloudflare Dashboard (`Workers & Pages → krikbuzz-live-backend → Settings → Variables and Secrets`) to seed `admin@krikbuzz.live` and unlock `POST /api/matches/demo/simulate` (`+1 Ball` / `+6 Over` UI buttons).

> **Note for incognito testing:** Live scoreboard, ball feed, leaderboard, chat history, Ask the Match, and WebSocket replay all work immediately in an incognito window without signing in.

---

## Environment Configuration (`.env.example`)

Copy [`.env.example`](./.env.example) to `.env` for local Express + MongoDB development. **No real secrets are committed to Git.**

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `MONGODB_URI` | Local/Docker | MongoDB connection string (Atlas or local Docker) |
| `JWT_SECRET` | Local/Docker | Long random signing secret (Worker auto-generates a 256-bit secret in DO storage if omitted) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | Local / Optional Worker | Admin account seed credentials |
| `GEMINI_API_KEY` | Optional | Enables `gemini-3.5-flash-lite` commentary, moderation & Q&A; deterministic fallback runs if omitted |
| `GEMINI_MODEL` | Optional | Defaults to `gemini-3.5-flash-lite` |
| `REDIS_ENABLED` / `REDIS_URL` | Optional | Multi-instance Pub/Sub & rate limiting on Express (`auto` falls back to memory) |
| `SIMULATOR_ENABLED` / `SIMULATOR_INTERVAL_MS` | Optional | Demo ball emitter toggle and interval (`3000` ms) |
| `CRICKET_API_URL` / `CRICKET_API_KEY` | Optional | External live match feed (`GET /api/matches/external`) |
| `CORS_ORIGIN` | Prod | Comma-separated allowed origins (locked on Worker to production Vercel URLs) |
| `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` | Frontend | Put in `Frontend/.env.local` locally and in Vercel Project Env Vars for prod |

---

## Local Setup

### Prerequisites
- Node.js `>= 20`
- MongoDB `>= 6` (local or Atlas URI)
- Optional: Docker (for local MongoDB + Redis)

### 1. Environment files
```bash
cp .env.example .env
# Edit .env with your MONGODB_URI, JWT_SECRET, ADMIN_PASSWORD, and optional GEMINI_API_KEY

cat <<'EOF' > Frontend/.env.local
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_WS_URL=ws://localhost:4000/ws
EOF
```

### 2. Optional: Start MongoDB & Redis with Docker
```bash
docker compose up -d
```

### 3. Run Backend (Express 5 + MongoDB)
```bash
cd Backend
npm install
npm run migrate
npm run seed
npm run dev
```

### 4. Run Frontend (Next.js 16)
```bash
cd ../Frontend
npm install
npm run dev
```

Open http://localhost:3000 (API directory at http://localhost:4000).

### 5. Run Tests & Worker Build
```bash
cd Backend

# 36 unit & integration tests across 13 suites (auth, scorecard, WS, Phase 4, Phase 5, external, Web Crypto auth)
npm test

# Bundle Cloudflare Worker (Backend/dist/worker.js)
npm run build:worker

# 50-client WebSocket fan-out & zero-gap reconnect replay benchmark (requires running backend)
npm run test:ws-load
```

---

## API & WebSocket Contract

| Method & Path | Auth | Description |
| :--- | :--- | :--- |
| `GET /` | Public | Friendly API directory |
| `GET /api/health` | Public | `{ "status": "ok" }` |
| `GET /api/health/ready` | Public | Database status, Pub/Sub mode, active WS client count |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (always `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/auth/me` | Bearer | Current authenticated user |
| `GET /api/matches` | Public | Match list with live scorecard summaries |
| `GET /api/matches/external` | Public | Optional external live matches (CricketData.org) |
| `GET /api/matches/:id` | Public | Full match snapshot + latest 30 deliveries |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Deliveries strictly after `seq`, ascending |
| `POST /api/matches/:id/simulate` | Bearer (`admin`) | Emit `{ count }` (`1..50`) balls (`403` for `fan`) |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replay missed balls then stream live `ball`, `commentary`, `chat`, `leaderboard_updated`, `innings_summary` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`); `409` locked/duplicate |
| `GET /api/matches/:id/predictions/me` | Bearer | Logged-in user's predictions & `nextOpenOver` |
| `GET /api/matches/:id/leaderboard` | Public | Ranked prediction leaderboard |
| `GET /api/matches/:id/chat` | Public | Recent chat history (chronological) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` (`429` rate limit, `422` moderated) |
| `POST /api/matches/:id/ask` | Public / Bearer | `{ question }` → `{ answer, source, factsSnapshot }` (`429` rate limit) |
| `GET /api/matches/:id/summary` | Public | Latest 3-highlight AI innings summary (`G2`) |

---

## Project Structure

```text
krikbuzz-live/
├── Backend/
│   ├── src/
│   │   ├── config/          # Zod-validated env loader (Express)
│   │   ├── db/              # MongoDB client, index migration, idempotent seed
│   │   ├── lib/             # auth, errors, scorecard, predictions, pureMatch (shared pure helpers)
│   │   ├── middleware/      # JWT/RBAC guards & error handler
│   │   ├── realtime/        # Pub/Sub adapter (Redis/memory), WS hub, sliding-window rate limiter
│   │   ├── routes/          # health, auth, matches, predictions, chat, ai
│   │   ├── services/        # matchEngine, moderation, matchAi, externalFeed
│   │   ├── worker/          # webAuth.js (zero-dep Web Crypto PBKDF2 + HS256 JWT)
│   │   ├── app.js           # Express app assembly
│   │   ├── server.js        # Express + ws HTTP entrypoint
│   │   └── worker.js        # Cloudflare Worker + MatchHub SQLite Durable Object entrypoint
│   ├── scripts/             # ws-load-test.js (50-client fan-out & replay test)
│   ├── test/                # 7 node:test files (36 tests / 13 suites)
│   └── wrangler.jsonc       # Cloudflare Worker & Durable Object config
├── Frontend/
│   ├── src/
│   │   ├── app/             # layout.jsx, page.jsx, globals.css, manifest.js, icon.svg
│   │   ├── components/      # MatchCentreShell, CricketPitchWidget, PredictPanel, ChatPanel, AskPanel, Auth
│   │   └── lib/             # config.js, api.js
│   └── vercel.json          # Vercel Next.js config
├── ARCHITECTURE.md          # Diagrams, data model & engineering trade-offs
├── DEPLOYMENT.md            # Cloudflare Workers + Vercel + Docker guide
├── docker-compose.yml       # Local MongoDB + Redis
└── docker-compose.prod.yml  # Full-stack self-hosted Docker Compose
```

---

## AI Usage Log

This project uses AI both **during development** (coding assistant) and **at runtime** (grounded match features with deterministic fallbacks).

| Area | Tool / Model | What Was Done | Human Verification / Fix |
| :--- | :--- | :--- | :--- |
| **Stack & Scaffold** | Antigravity AI Assistant | Scaffolded Express 5 + MongoDB + `ws` backend and Next.js 16 + Tailwind v4 frontend; later refactored initial TypeScript drafts to pure ES6 JavaScript (`.js`/`.jsx`) per project requirement. | Removed stale `auth.ts` importing deleted types; verified `npm test` and `next build`. |
| **UI Theme & Interactivity** | Antigravity AI Assistant | Built light, solid-color futuristic cricket UI with Wagon Wheel, 22-Yard Pitch corridor, Toss Coin, sliding pill tabs, offline cache, PWA manifest, and voice input. | Iteratively refined from initial dark/plain draft to remove dark/neon/plain modes per user direction. |
| **Realtime, Moderation & DB Fixes** | Antigravity AI Assistant | Implemented subscribe-first replay buffer, sliding-window rate limiter, rule + AI moderation, and MongoDB `match_epoch` migrations. | Fixed WS test double-listener (`ball #4`), widened profanity regex (`\bfuck\w*`), handled Atlas `NamespaceNotFound` (`code: 26`) on fresh DBs. |
| **Runtime AI Integration** | Gemini API (`gemini-3.5-flash-lite`) | Powers async highlight commentary, chat moderation, grounded `MATCH_FACTS` Q&A (`/ask`), and `G2` 3-bullet innings summaries. | `gemini-2.5-flash` returned HTTP `404` for new keys → switched to `gemini-3.5-flash-lite`; added 60s `429` cooldown + highlight-only commentary throttle (`4`, `6`, `W`, or ≥20s gap) + full deterministic fallback. |
| **Cloudflare Worker Port & Deploy** | Antigravity AI Assistant | Extracted pure shared logic (`src/lib/pureMatch.js`), added Web Crypto auth (`src/worker/webAuth.js`), implemented `MatchHub` SQLite Durable Object (`src/worker.js`), and deployed Worker + Vercel frontend. | Verified 36/36 unit tests, `46 KB` clean `esbuild` bundle (0 Node shims), live `CORS` preflight locking, `wss://` handshake & replay, and `HTTP 200` on Vercel. |

---

## Additional Docs

- Earlier blueprint docs retained for reference: [`krikbuzz_live_architecture_development_guide.md`](./krikbuzz_live_architecture_development_guide.md) and [`krikbuzz_live_project_readme.md`](./krikbuzz_live_project_readme.md).
- License: MIT
