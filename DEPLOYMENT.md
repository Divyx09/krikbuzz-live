# Krikbuzz Live — Deployment Guide (Phase 6)

Everything is ready to deploy in either **Managed Cloud** (recommended) or **Self-Hosted Docker**.

> **Security reminder:** Never commit `.env` or `Frontend/.env.local`. Always replace `JWT_SECRET` (at least 32 random chars) and `ADMIN_PASSWORD` in production.

---

## Option A — Managed Cloud (Recommended)

**Stack:** MongoDB Atlas + Upstash Redis + **Render** (`Backend/`) + **Vercel** (`Frontend/`)

### 1. Provision MongoDB Atlas & Upstash Redis
1. **MongoDB Atlas:** Create a cluster → create a DB user → allow network access (`0.0.0.0/0` or Render egress IPs) → copy `MONGODB_URI` (e.g. `mongodb+srv://.../krikbuzz?retryWrites=true&w=majority`).
2. **Upstash Redis:** Create a Redis database → copy the `rediss://...` URL as `REDIS_URL`. *(Optional: if omitted, `REDIS_ENABLED=auto` falls back to single-instance in-memory mode.)*

### 2. Deploy `Backend/` to Render
This repo includes [`render.yaml`](./render.yaml) configured for `Backend/`.
1. Push this repo to GitHub/GitLab.
2. In Render: **New → Blueprint** → select the repo.
3. Fill in the secret env vars (`sync: false`):
   - `MONGODB_URI` — your Atlas connection string
   - `REDIS_URL` — your Upstash `rediss://` URL (or leave blank for `memory` fallback)
   - `CORS_ORIGIN` — your deployed Vercel URL (e.g. `https://krikbuzz-live.vercel.app`)
   - `ADMIN_PASSWORD` — strong admin password for `admin@krikbuzz.live`
   - `GEMINI_API_KEY` — your Gemini key (`GEMINI_MODEL=gemini-3.5-flash-lite` is pre-set)
4. Render runs `npm ci`, then `npm run migrate && npm run seed && npm start`, and checks `/api/health`.
5. Note your backend URL: e.g. `https://krikbuzz-live-backend.onrender.com`.

### 3. Deploy `Frontend/` to Vercel
[`Frontend/vercel.json`](./Frontend/vercel.json) is pre-configured.
1. In Vercel: **Add New Project** → import the repo.
2. Set **Root Directory** to `Frontend`.
3. Add Environment Variables:
   - `NEXT_PUBLIC_API_URL=https://krikbuzz-live-backend.onrender.com`
   - `NEXT_PUBLIC_WS_URL=wss://krikbuzz-live-backend.onrender.com/ws`
4. Deploy. *(Notice **`wss://`**, not `ws://`, for HTTPS sites!)*
5. Go back to Render and verify `CORS_ORIGIN` matches your exact Vercel origin (no trailing slash).

---

## Option B — Full-Stack Docker Compose (VPS / Local Prod Test)

Uses [`docker-compose.prod.yml`](./docker-compose.prod.yml) with `mongodb`, `redis`, `backend`, and `frontend`.

```bash
cp .env.example .env
# Edit .env: set strong JWT_SECRET, ADMIN_PASSWORD, and GEMINI_API_KEY
# For remote VPS, set CORS_ORIGIN, NEXT_PUBLIC_API_URL, NEXT_PUBLIC_WS_URL to your domain

docker compose -f docker-compose.prod.yml up -d --build
```

Check container status and logs:
```bash
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f backend
```

*(For local dev against only DB + Redis containers, use `docker compose up -d` with [`docker-compose.yml`](./docker-compose.yml).)*

---

## Post-Deploy Verification Checklist

Replace `BACKEND_URL` and `WS_URL` with your deployed endpoints:

```bash
# 1. Health & readiness (expect database: "connected", pubsub: "redis" or "memory")
curl -i https://YOUR_BACKEND_URL/api/health
curl -i https://YOUR_BACKEND_URL/api/health/ready

# 2. Match snapshot & live simulator
curl https://YOUR_BACKEND_URL/api/matches/demo

# 3. Grounded Gemini Q&A
curl -X POST https://YOUR_BACKEND_URL/api/matches/demo/ask \
  -H "Content-Type: application/json" \
  -d '{"question":"What is the current score and top scorer?"}'

# 4. 50-client WebSocket fan-out (< 1s) & zero-gap reconnect replay
cd Backend
TEST_BASE_URL="https://YOUR_BACKEND_URL" \
TEST_WS_URL="wss://YOUR_BACKEND_URL/ws" \
ADMIN_PASSWORD="YOUR_ADMIN_PASSWORD" \
npm run test:ws-load
```

Open your deployed Frontend URL and verify:
- Header shows `API connected` and scoreboard badge shows `Live · WS (redis)` (or `memory`).
- Clicking **Test Drop** → wait 6–9 seconds → **Reconnect & Replay** catches up every missed ball in order.
- Signing in enables **Predict** (`0–5` / `6–10` / `11+`), **Fan Chat** (rate-limited + Gemini-moderated), and admin **`+1 Ball` / `+6 Over`** controls for `admin@krikbuzz.live`.
- **Ask AI** returns `Gemini` answers for match stats and refuses off-topic prompts.
