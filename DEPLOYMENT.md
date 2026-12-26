# Krikbuzz Live — Deployment Guide (Cloudflare Workers + Vercel)

## Live Production URLs (Already Deployed!)

- **Frontend (Vercel):** `https://krikbuzz-live-seven-pi.vercel.app`
- **API Base URL (Cloudflare Worker):** `https://krikbuzz-live-backend.divyaattarde94.workers.dev`
- **WebSocket URL (Cloudflare Worker):** `wss://krikbuzz-live-backend.divyaattarde94.workers.dev/ws`
- **Worker `CORS_ORIGIN`:** Locked to `https://krikbuzz-live-seven-pi.vercel.app` and `https://krikbuzz-live-divyx09s-projects.vercel.app`
- **Runtime:** Cloudflare Workers + SQLite Durable Object (`MatchHub` with Hibernation WebSockets, idle-aware 3s alarm simulator, rate limits, and `observability` logs & traces enabled).
- **Config:** [`Backend/wrangler.jsonc`](./Backend/wrangler.jsonc) · [`Frontend/vercel.json`](./Frontend/vercel.json) · **Entry:** [`Backend/src/worker.js`](./Backend/src/worker.js) · **Build:** `cd Backend && npm run build:worker`

> **Database Architecture Note:** On Cloudflare Workers Free tier, the Worker uses its built-in **SQLite Durable Object** directly for `< 2ms` atomic sequencing, predictions, chat, users, and zero-cold-start WebSocket replay (avoiding `10ms` Free-tier CPU timeouts and needing zero Redis). Local dev / Docker / VPS (`Backend/src/server.js`) continues to use **MongoDB Atlas** (`MONGODB_URI`).

---

## Step 1 — Add Secrets on Cloudflare (Securely!)

Never paste secret values into chat or commit them to Git. Add them in **Cloudflare Dashboard → Workers & Pages → `krikbuzz-live-backend` → Settings → Variables and Secrets** (type: **Secret**), OR run interactively from `Backend/`:

```bash
cd Backend
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put JWT_SECRET
# Optional real-world matches:
npx wrangler secret put CRICKET_API_KEY
```

*(Note: `JWT_SECRET` auto-generates a strong 256-bit key in Durable Object storage if omitted, and `GEMINI_MODEL=gemini-3.5-flash-lite` is pre-configured. Setting `ADMIN_PASSWORD` seeds `admin@krikbuzz.live` automatically on the next request.)*

---

## Step 2 — Frontend on Vercel (Already Deployed!)

[`Frontend/vercel.json`](./Frontend/vercel.json) is linked to `Divyx09/krikbuzz-live` (`rootDirectory: Frontend`, production branch `main`), so every push to `main` redeploys automatically.

Configured Vercel Environment Variables (`production`, `preview`, `development`):

```env
NEXT_PUBLIC_API_URL=https://krikbuzz-live-backend.divyaattarde94.workers.dev
NEXT_PUBLIC_WS_URL=wss://krikbuzz-live-backend.divyaattarde94.workers.dev/ws
```

`CORS_ORIGIN` on the Worker and in [`Backend/wrangler.jsonc`](./Backend/wrangler.jsonc) allows `https://krikbuzz-live-seven-pi.vercel.app` and `https://krikbuzz-live-divyx09s-projects.vercel.app`. If you later attach a custom domain, add it (comma-separated, no trailing slash) to `CORS_ORIGIN`.

---

## Step 3 — Verify Live Production

```bash
# 1. Health & readiness
curl https://krikbuzz-live-backend.divyaattarde94.workers.dev/api/health
curl https://krikbuzz-live-backend.divyaattarde94.workers.dev/api/health/ready

# 2. Grounded Q&A
curl -X POST https://krikbuzz-live-backend.divyaattarde94.workers.dev/api/matches/demo/ask \
  -H "Content-Type: application/json" \
  -d '{"question":"What is the current score?"}'

# 3. 50-client WSS fan-out & reconnect replay (after setting ADMIN_PASSWORD secret)
cd Backend
TEST_BASE_URL="https://krikbuzz-live-backend.divyaattarde94.workers.dev" \
TEST_WS_URL="wss://krikbuzz-live-backend.divyaattarde94.workers.dev/ws" \
ADMIN_PASSWORD="YOUR_ADMIN_PASSWORD" \
npm run test:ws-load
```

---

## Updating the Worker Later

```bash
cd Backend
npm run build:worker
npx wrangler deploy
```

---

## Alternative: Self-Hosted Full-Stack Docker (Express + MongoDB + Redis)

Uses [`docker-compose.prod.yml`](./docker-compose.prod.yml):

```bash
cp .env.example .env
# Edit .env with strong JWT_SECRET, ADMIN_PASSWORD, MONGODB_URI, GEMINI_API_KEY
docker compose -f docker-compose.prod.yml up -d --build
```
