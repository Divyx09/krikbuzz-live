# Krikbuzz Live — Architecture

This document describes the **actual implemented architecture**, data model, realtime guarantees, AI grounding pipeline, and key engineering trade-offs for **Krikbuzz Live**.

- **Production Frontend:** Vercel — Next.js 16.5.3 (Turbopack, JS/JSX, App Router)
- **Production Backend:** Cloudflare Workers + SQLite Durable Object (`MatchHub`, Hibernation WebSockets)
- **Local / Self-Hosted Backend:** Express 5 (ES6 modules) + MongoDB + native `ws` + Redis *(with automatic in-memory fallback)*
- **Shared Pure Domain Logic:** `Backend/src/lib/{scorecard.js,predictions.js,pureMatch.js}`

---

## 1. System Architecture Diagrams

### 1.1 Production Deployment Architecture (Vercel + Cloudflare Workers)

```mermaid
flowchart TB
    Browser["Web / Mobile PWA Client (Next.js 16)"]
    Vercel["Vercel Edge & Static Hosting\nkrikbuzz-live-seven-pi.vercel.app"]
    Worker["Cloudflare Worker Entry\nkrikbuzz-live-backend.divyaattarde94.workers.dev"]
    DO["MatchHub SQLite Durable Object\nHibernation WS + Alarm Simulator"]
    SQLite[("Embedded DO SQLite\nusers, matches, balls, predictions,\nchat_messages, rate_limits, meta")]
    Gemini["Gemini API\ngemini-3.5-flash-lite"]
    ExtAPI["CricketData.org API\n(Optional)"]

    Browser -->|"Static App Shell & Assets"| Vercel
    Browser -->|"REST (CORS locked to Vercel origins)"| Worker
    Browser <-->|"WSS /ws?matchId=demo&since=seq"| Worker
    Worker -->|"stub.fetch() -> primary hub"| DO
    DO <-->|"ACID Sync SQL"| SQLite
    DO -.->|"Async Highlight Commentary /\nModeration / Grounded Q&A"| Gemini
    DO -.->|"GET /api/matches/external (cached)"| ExtAPI
```

### 1.2 Local / Self-Hosted Horizontal Scaling Architecture (Express + MongoDB + Redis)

```mermaid
flowchart TB
    Clients["Web Clients & 50-Client WS Load Test"]
    LB["Load Balancer"]
    API1["Express 5 + ws Instance 1"]
    API2["Express 5 + ws Instance 2"]
    Sim["Ball Simulator (demo, 3s interval)"]
    Mongo[("MongoDB / Atlas\nusers, matches, balls,\npredictions, chat_messages")]
    Redis[("Redis Pub/Sub & Sorted Sets\n(auto in-memory fallback)")]
    Gemini["Gemini API\ngemini-3.5-flash-lite"]

    Clients <-->|"REST / WS"| LB
    LB --> API1
    LB --> API2
    Sim -->|"Commit Ball"| API1
    API1 <-->|"Atomic $inc last_seq"| Mongo
    API2 <--> Mongo
    API1 <-->|"PUBLISH / SUBSCRIBE match:demo"| Redis
    API2 <--> Redis
    API1 -.->|"Async AI + 60s 429 cooldown"| Gemini
```

### 1.3 Live Delivery & Decoupled Async AI Path

The scoring hot path never waits for an LLM call.

```mermaid
sequenceDiagram
    autonumber
    participant Sim as Ball Simulator (3s Alarm / Timer)
    participant Engine as MatchHub / Match Engine
    participant DB as SQLite DO / MongoDB
    participant Bus as DO Broadcast / Redis Pub/Sub
    participant Client as Connected Fans
    participant AI as Gemini (gemini-3.5-flash-lite)

    Sim->>Engine: Generate next T20 delivery (demo)
    Engine->>DB: Atomically increment last_seq -> INSERT ball (seq = N)
    DB-->>Engine: Committed (seq = N)

    par Fast Hot Path (< 50ms)
        Engine->>Bus: Emit { type: "ball", seq: N, ... }
        Bus-->>Client: Push live delivery + updated scorecard
    and Async AI Commentary Path (Non-blocking, Highlight-Throttled)
        Note over Engine,AI: Triggers on 4, 6, W, or >= 20s since last AI call (fallback if unset/429)
        Engine->>AI: Single-ball JSON prompt
        AI-->>Engine: One-line grounded commentary
        Engine->>DB: UPDATE balls SET commentary WHERE seq = N
        Engine->>Bus: Emit { type: "commentary", seq: N, text }
        Bus-->>Client: Patch commentary in feed
    end
```

### 1.4 Reconnect & Zero-Gap Replay Protocol

```mermaid
sequenceDiagram
    autonumber
    participant Client as Reconnecting Fan
    participant Hub as WS Hub
    participant DB as SQLite DO / MongoDB

    Note over Client: Client persists highest ball seq (e.g. lastSeq = 42) in localStorage
    Client->>Hub: Connect /ws?matchId=demo&since=42
    Hub->>Hub: Subscribe first (replaying = true, buffer live events)
    Hub->>DB: SELECT balls WHERE match_id='demo' AND seq > 42 ORDER BY seq ASC
    DB-->>Hub: Returns [43, 44, 45]
    Hub-->>Client: replay_start -> balls [43, 44, 45] -> replay_end
    Hub->>Hub: Drain buffer, skip any ball with seq <= lastSeq
    Note over Client,Hub: Non-ball events (commentary, chat, leaderboard_updated, innings_summary) bypass seq dedup
```

---

## 2. Data Model

Both storage backends enforce the **exact same relational invariants**: strictly monotonic `seq` per match, `epoch` scoping so looping `demo` matches never collide with historical predictions, and unique constraints preventing double-submission.

### 2.1 Production ER Diagram (Cloudflare Durable Object SQLite)

```mermaid
erDiagram
    USERS ||--o{ PREDICTIONS : submits
    USERS ||--o{ CHAT_MESSAGES : sends
    MATCHES ||--o{ BALLS : contains
    MATCHES ||--o{ PREDICTIONS : scopes
    MATCHES ||--o{ CHAT_MESSAGES : hosts

    META {
        text key PK "jwt_secret | last_active_at"
        text value
    }

    USERS {
        text id PK
        text email UK
        text password_hash "PBKDF2-SHA256 (100k)"
        text name
        text role "fan | admin"
        text created_at
    }

    MATCHES {
        text id PK "demo"
        text title
        text team_a
        text team_b
        text status "live | finished"
        int current_innings
        int max_overs "20"
        int last_seq "monotonic counter"
        int match_epoch "increments on match reset"
        text batting_team
        text bowling_team
        int target_runs "nullable"
        text latest_summary "JSON (G2 3-highlight summary)"
        text updated_at
    }

    BALLS {
        int id PK
        text match_id FK
        int epoch
        int seq UK "UNIQUE(match_id, seq)"
        int innings
        int over_no "0-indexed"
        int ball_in_over "legal balls 1..6"
        int is_legal "0 | 1"
        int runs_off_bat
        int extras
        text extra_type "WD | NB | B | LB | NULL"
        int is_wicket "0 | 1"
        text wicket_type
        text batter
        text bowler
        text shot_zone
        text description
        text commentary "async AI / deterministic"
        text created_at
    }

    PREDICTIONS {
        text id PK
        text match_id FK
        int epoch
        text user_id FK
        text user_name
        int innings
        int over_no "UNIQUE(match_id, epoch, user_id, innings, over_no)"
        text bucket "0-5 | 6-10 | 11+"
        int points_awarded "10 | 3 | 0 | NULL"
        int actual_runs
        text actual_bucket
        text created_at
    }

    CHAT_MESSAGES {
        text id PK
        text match_id FK
        text user_id FK
        text user_name
        text text
        text created_at
    }

    RATE_LIMITS {
        text key "chat:matchId:userId | ask:matchId:actor"
        int ts "epoch ms sliding window"
    }
```

### 2.2 MongoDB Collections & Indexes (Express Backend)

Defined in [`Backend/src/db/migrate.js`](./Backend/src/db/migrate.js):

| Collection | Key Indexes | Purpose |
| :--- | :--- | :--- |
| `users` | `uniq_users_email` (`{ email: 1 }`, unique) | Fan/admin credentials (`bcryptjs`) |
| `matches` | `_id` (`"demo"`) | Atomic `$inc: { last_seq: 1 }`, `match_epoch`, innings state, `latest_summary` |
| `balls` | `uniq_balls_match_seq` (`{ match_id, seq }`, unique), `idx_balls_match_innings_over`, `idx_balls_match_epoch_seq` | Append-only ball ledger for scorecard & replay |
| `predictions` | `uniq_predictions_user_over` (`{ match_id, epoch, user_id, innings, over_no }`, unique), `idx_predictions_match_user` | Prevents duplicate picks per over per epoch; catches `E11000` → `409` |
| `chat_messages` | `idx_chat_messages_match_created` (`{ match_id: 1, created_at: -1 }`) | Recent chronological match chat |

*(In `migrate.js`, legacy `uniq_predictions_user_over` indexes missing `epoch` are automatically dropped, and `NamespaceNotFound` code `26` on fresh Atlas databases is safely handled.)*

---

## 3. Core Engineering Guarantees

1. **Deterministic Scorecard (`computeScorecard`):** Totals, legal balls (`overs = floor(legal/6) + "." + (legal%6)`), extras (`WD`, `NB`, `B`, `LB`), batters, bowlers, run rate, and target are computed purely from `balls` in code — never by the LLM.
2. **Grounded AI (`buildMatchFacts` + `MATCH_FACTS`):** `POST /api/matches/:id/ask` computes verified JSON stats first and passes them to `gemini-3.5-flash-lite` at `temperature: 0` with strict refusal instructions for missing facts and prompt injection. If `GEMINI_API_KEY` is unset or rate-limited (`429`), `answerFromMatchFacts` answers deterministically locally.
3. **Strict RBAC & Input Validation:** Signup always forces `role: "fan"`. `POST /simulate` requires `role: "admin"` (`403` for fans). Inputs are validated before DB writes (`zod` on Express; explicit validators on Worker).
4. **Epoch-Safe Demo Looping:** Because `demo` loops continuously through 20-over innings, `match_epoch` increments on reset so old predictions never conflict with or leak into a new game while `seq` remains globally monotonic for zero-gap WS replay.
5. **Idle-Aware Cost Control:** On Cloudflare Workers, the Durable Object alarm pauses ball simulation after 2 minutes with 0 connected WS clients, keeping Free-tier request/row usage minimal while waking seamlessly when a visitor opens the app.

---

## 4. Key Trade-Offs

| Decision | Chosen Option | Alternative Considered | Trade-Off & Rationale |
| :--- | :--- | :--- | :--- |
| **Production Backend Runtime** | Cloudflare Workers + SQLite Durable Object (`MatchHub`) | Render container + MongoDB Atlas | Avoids Render free-tier cold-start sleeps (50s+) and avoids Cloudflare Free-tier `10ms` CPU timeouts from cold `mongodb` TCP handshakes + `bcryptjs`. Trade-off: dual runtime (`server.js` for MongoDB/Docker + `worker.js` for edge SQLite), mitigated by sharing pure logic in `src/lib/`. |
| **Auth Crypto on Worker** | Zero-dependency Web Crypto `PBKDF2-SHA256` + `HS256` JWT | `bcryptjs` + `jsonwebtoken` | Keeps bundle at `46 KB` raw (`15.2 KB` gzipped) with `< 1ms` CPU overhead and zero Node polyfills. Trade-off: different hash format from local `bcryptjs` (DBs are independent). |
| **Language** | Pure JavaScript (ES6 modules, `.js`/`.jsx`) | TypeScript | Matches project requirement for simpler, build-free Express development and faster iteration. Trade-off: no compile-time static types; mitigated with runtime validation (`zod`/manual checks) and 36 automated tests. |
| **Realtime Transport** | Native WebSockets (`ws` / DO Hibernation WS) + `seq` replay | Polling or Socket.IO | Lower overhead and exact control over `?matchId=&since=` query params and buffer-while-replaying. Trade-off: slightly more custom client reconnect code (exponential backoff + `localStorage` `lastSeq`). |
| **Single-Hub Durable Object** | One `MatchHub` (`"primary"`) instance | Per-match sharded DOs | Simpler coordination across users, matches, and global auth for a single active match centre. Trade-off: single hot DO ceiling — sharding by `matchId` (with a separate auth/user store) is the next scaling step at 100k+ concurrent fans. |
| **AI Commentary Throttling** | Highlight balls (`4`, `6`, `W`, or ≥20s gap) + 60s `429` cooldown | Calling Gemini on every 3s ball | Free-tier Gemini quota exhausts quickly under a 3s simulator; throttling + deterministic fallbacks keep the feed rich and responsive without hammering the API. |
| **JWT Secret Handling** | Auto-generated 256-bit secret persisted in DO `meta` if env unset | Crash on startup when secret missing | Guarantees the Worker runs securely out of the box in incognito demo mode without exposing secrets. Setting `JWT_SECRET` explicitly overrides it for multi-worker token portability. |

---

## 5. What Breaks First at 100,000 Fans

1. **Single-hub WebSocket concurrency / memory:**
   - *Express:* Move behind a load balancer with multiple instances bridged by Redis Pub/Sub (`G1`, already wired).
   - *Cloudflare:* Shard Durable Objects per `matchId` and separate fan-out relay shards from the authoritative writer DO.
2. **Reconnect thundering herd:** Cache the latest ~120 deliveries in memory / Redis Sorted Set so `?since=<seq>` replays avoid scanning the primary DB, and add jitter to client exponential backoff.
3. **LLM rate limits & cost:** Already decoupled from the hot path; at scale, batch/queue commentary jobs per over or highlight event and serve cached answers for common `/ask` intents.
