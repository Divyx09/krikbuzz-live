# Krikbuzz Live — Full Architecture & Development Guide

> **Final Implementation Note:** While this blueprint originally listed PostgreSQL and TypeScript, the implemented project uses **MongoDB (`mongodb` driver)** with atomic `$inc` sequencing, unique indexes (`E11000`), and `match_epoch` rollovers; **Express 5 + ES6 JavaScript** (`Backend/`); **Next.js 15 + JavaScript/JSX** (`Frontend/`); **`gemini-3.5-flash-lite`** (replacing `gemini-2.5-flash`, which returned `404` for new keys); and **Redis Pub/Sub + Sorted Set rate limiting** with an automatic single-instance in-memory fallback. See [`krikbuzz_live_project_readme.md`](./krikbuzz_live_project_readme.md) and [`DEPLOYMENT.md`](./DEPLOYMENT.md) for current setup and live endpoints.

This document provides the complete engineering blueprint for building **Krikbuzz Live**, a real-time, mobile-first cricket match centre with WebSocket fan-out, sequence-based reconnect replay, over predictions, moderated fan chat, and grounded AI features.

---

## 1. System Overview & Recommended Stack

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Frontend** | Next.js (App Router) / React + Tailwind CSS | Mobile-first UI, fast state updates, easy PWA setup |
| **Backend API** | Node.js + Express (TypeScript) | Clean REST contract, shared TypeScript types |
| **Realtime Hub** | `ws` (Native WebSockets) | Low overhead, exact control over `?matchId=&since=` query params and replay buffering |
| **Primary DB** | PostgreSQL | ACID transactions for monotonic `seq`, unique constraints for predictions |
| **Pub/Sub & Cache** | Redis | Multi-instance WS fan-out (G1) + sliding-window chat rate limiting |
| **AI Provider** | Gemini API (`gemini-2.5-flash`) | Fast, low-latency commentary, moderation, and grounded Q&A |

---

## 2. UML Diagrams

> **Tip:** All diagrams below use **Mermaid.js**, which renders automatically on GitHub, GitLab, VS Code (with Markdown Preview Mermaid Support), and Notion.

### 2.1 Use Case Diagram

```mermaid
flowchart LR
    Guest([Guest / Unauthenticated])
    Fan([Fan])
    Admin([Admin])

    subgraph Krikbuzz Live System
        UC1((View Live Scoreboard & Feed))
        UC2((Sign Up / Log In))
        UC3((Reconnect & Catch Up Missed Balls))
        UC4((Submit Over Prediction))
        UC5((View Live Leaderboard))
        UC6((Send Moderated Chat Message))
        UC7((Ask the Match - AI Q&A))
        UC8((Trigger / Control Ball Simulator))
    end

    Guest --> UC1
    Guest --> UC2
    Guest --> UC3
    Guest --> UC5
    Guest --> UC7

    Fan --> UC1
    Fan --> UC3
    Fan --> UC4
    Fan --> UC5
    Fan --> UC6
    Fan --> UC7

    Admin --> UC8
    Admin --> UC1
```

### 2.2 Component / System Architecture Diagram

```mermaid
flowchart TB
    subgraph Clients
        Web[Mobile-First Web Client / PWA]
        TestClient[50+ Load / Contract Test Clients]
    end

    subgraph Backend Cluster
        LB[Load Balancer]
        API1[API + WS Instance 1]
        API2[API + WS Instance 2]
        Sim[Ball Simulator Worker - matchId: demo]
    end

    subgraph Data & AI Services
        PG[(PostgreSQL)]
        Redis[(Redis Pub/Sub & Rate Limit)]
        LLM[Gemini API]
    end

    Web -->|REST / WS| LB
    TestClient -->|REST / WS| LB
    LB --> API1
    LB --> API2

    Sim -->|Commit Delivery| API1
    API1 <--> PG
    API2 <--> PG

    API1 <-->|Publish / Subscribe match:*| Redis
    API2 <-->|Publish / Subscribe match:*| Redis

    API1 -.->|Async Commentary / Moderation / Q&A| LLM
```

### 2.3 Sequence Diagram: Live Delivery, Async AI & Fan-Out

Shows how the **hot path** (< 1s delivery) is completely decoupled from the **LLM path**.

```mermaid
sequenceDiagram
    autonumber
    participant Sim as Ball Simulator
    participant API as Match Engine (API)
    participant DB as PostgreSQL
    participant Redis as Redis Pub/Sub
    participant WS as WS Hub (All Instances)
    participant Client as Connected Fans (N)
    participant AI as Gemini API

    Sim->>API: Generate next ball (demo match)
    API->>DB: BEGIN -> Increment last_seq -> INSERT ball (seq = N) -> COMMIT
    DB-->>API: Ball committed (seq = N)

    par Fast Hot Path (< 100ms)
        API->>Redis: PUBLISH match:demo { type: "ball", seq: N, ... }
        Redis->>WS: Broadcast to subscribed instances
        WS-->>Client: Push JSON { type: "ball", seq: N, ... }
    and Async AI Commentary Path (Non-blocking)
        API->>AI: Prompt with single ball JSON only
        AI-->>API: "One-line grounded commentary"
        API->>DB: UPDATE balls SET commentary = ... WHERE seq = N
        API->>Redis: PUBLISH match:demo { type: "commentary", seq: N, text }
        Redis->>WS: Broadcast commentary patch
        WS-->>Client: Update commentary for ball seq = N
    end
```

### 2.4 Sequence Diagram: Reconnect & Zero-Gap Replay

Guarantees **no missed balls** and **no duplicates** when a fan reconnects after losing network.

```mermaid
sequenceDiagram
    autonumber
    participant Client as Reconnecting Fan
    participant WS as WS Hub
    participant Redis as Redis Pub/Sub
    participant DB as PostgreSQL

    Note over Client: Client tracks lastSeq = 42 in memory/localStorage
    Client->>WS: Connect /ws?matchId=demo&since=42
    activate WS
    WS->>WS: Set state.replaying = true, state.buffer = []

    par Live ball arrives mid-replay
        Redis-->>WS: Live event { type: "ball", seq: 45 }
        WS->>WS: Push seq: 45 into state.buffer
    and DB Replay Query
        WS->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 42 ORDER BY seq ASC
        DB-->>WS: Returns balls [43, 44, 45]
    end

    WS-->>Client: Send ball seq = 43 (lastSeq = 43)
    WS-->>Client: Send ball seq = 44 (lastSeq = 44)
    WS-->>Client: Send ball seq = 45 (lastSeq = 45)

    WS->>WS: Set state.replaying = false
    WS->>WS: Drain state.buffer -> Skip seq 45 (since 45 <= lastSeq)
    Note over Client,WS: Now strictly live; next ball seq = 46 goes straight to client
    deactivate WS
```

### 2.5 Sequence Diagram: Moderated Fan Chat (Rate Limit + AI Moderation)

```mermaid
sequenceDiagram
    autonumber
    participant Fan as Fan Client
    participant API as REST API
    participant Redis as Redis (Rate Limit)
    participant AI as Gemini Moderation
    participant DB as PostgreSQL

    Fan->>API: POST /api/matches/demo/chat { text }
    API->>Redis: Check sliding window (max 5 msgs / 10s)
    alt Rate limit exceeded
        API-->>Fan: 429 Too Many Requests
    else Allowed
        API->>AI: Classify message for abuse/harassment
        alt Flagged as abusive
            API-->>Fan: 422 Unprocessable Entity { error: "Message blocked" }
        else Clean message
            API->>DB: INSERT INTO chat_messages
            API->>Redis: PUBLISH match:demo { type: "chat", ... }
            API-->>Fan: 201 Created
        end
    end
```

### 2.6 Entity-Relationship / Class Diagram (PostgreSQL Schema)

```mermaid
erDiagram
    USERS ||--o{ PREDICTIONS : submits
    USERS ||--o{ CHAT_MESSAGES : sends
    MATCHES ||--o{ BALLS : contains
    MATCHES ||--o{ PREDICTIONS : scopes
    MATCHES ||--o{ CHAT_MESSAGES : hosts

    USERS {
        uuid id PK
        text email UK
        text password_hash
        text name
        text role "fan | admin"
        timestamptz created_at
    }

    MATCHES {
        text id PK "e.g. demo"
        text title
        text team_a
        text team_b
        text status "live | finished"
        int current_innings
        int last_seq
        timestamptz updated_at
    }

    BALLS {
        bigserial id PK
        text match_id FK
        int seq UK "UNIQUE(match_id, seq)"
        int innings
        int over_no "0-indexed"
        int ball_in_over "legal balls 1..6"
        boolean is_legal
        int runs_off_bat
        int extras
        text extra_type "WD | NB | B | LB | NULL"
        boolean is_wicket
        text wicket_type
        text batter
        text bowler
        text commentary "async LLM output"
        timestamptz created_at
    }

    PREDICTIONS {
        bigserial id PK
        text match_id FK
        uuid user_id FK
        int innings
        int over_no "UNIQUE(match_id, user_id, innings, over_no)"
        text bucket "0-5 | 6-10 | 11+"
        int points_awarded "10 | 3 | 0 | NULL"
        timestamptz created_at
    }

    CHAT_MESSAGES {
        bigserial id PK
        text match_id FK
        uuid user_id FK
        text text
        timestamptz created_at
    }
```

---

## 3. Exact API & WebSocket Contract

| Endpoint | Method | Auth | Request / Query | Response |
| :--- | :--- | :--- | :--- | :--- |
| `/api/health` | `GET` | Public | — | `200` `{ "status": "ok" }` |
| `/api/auth/signup` | `POST` | Public | `{ email, password, name }` | `201` `{ token, user }` |
| `/api/auth/login` | `POST` | Public | `{ email, password }` | `200` `{ token, user }` |
| `/api/matches` | `GET` | Public | — | `200` `{ matches: [...] }` |
| `/api/matches/:id/balls` | `GET` | Public | `?since=<seq>` | `200` `{ balls: [...] }` |
| `/ws` | `WS` | Optional | `?matchId=<id>&since=<seq>` | Replay then live `{ type: "ball", seq, ... }` |
| `/api/matches/:id/predictions` | `POST` | Bearer | `{ innings, over, bucket }` | `201` created / `409` locked or duplicate |
| `/api/matches/:id/leaderboard` | `GET` | Public | — | `200` `{ leaderboard: [...] }` |
| `/api/matches/:id/chat` | `POST` | Bearer | `{ text }` | `201` / `429` rate limit / `422` abusive |
| `/api/matches/:id/ask` | `POST` | Public/Bearer | `{ question }` | `200` `{ answer: "..." }` |
| `/api/matches/:id/simulate` | `POST` | Bearer (`admin`) | optional `{ count }` | `200` / `403` for `fan` |

---

## 4. Step-by-Step Development Plan

### Phase 1: Foundation & Database (Day 1)
1. Initialize monorepo (`/backend`, `/frontend`) or single full-stack repository.
2. Spin up PostgreSQL and Redis locally via `docker-compose.yml`.
3. Create database schema migrations for `users`, `matches`, `balls`, `predictions`, and `chat_messages`.
4. Seed an admin account (`admin@krikbuzz.live`) and the `demo` match row.
5. Implement `/api/health`, `/api/auth/signup`, `/api/auth/login`, and JWT + role middleware (`requireAuth`, `requireRole('admin')`).

### Phase 2: Match Engine, Simulator & Scorecard (Day 2)
1. Build deterministic scorecard calculator (`computeScorecard(balls)`):
   * Count only `is_legal = true` balls toward overs (`Math.floor(legalBalls / 6) + "." + (legalBalls % 6)`).
   * Calculate run rate accurately to 2 decimal places.
2. Build the **Ball Simulator** that emits a realistic T20 delivery every **3 seconds** for `matchId = "demo"` (looping cleanly to innings 2 and resetting when done).
3. Protect `POST /api/matches/:id/simulate` with `admin` role middleware.
4. Implement `GET /api/matches` and `GET /api/matches/:id/balls?since=<seq>`.

### Phase 3: WebSocket Hub & Reconnect Replay (Day 3)
1. Attach `ws` server to the HTTP server on `/ws`.
2. Wire Redis Pub/Sub (`match:<id>`) so multiple backend instances stay in sync (G1).
3. Implement the **buffer-while-replaying** pattern so clients passing `?since=<seq>` receive every missed ball strictly in order, with zero gaps or duplicates.
4. Write an automated **50-client load & latency test** verifying every client receives balls in `< 1s`.

### Phase 4: Predictions, Leaderboard & Moderated Chat (Day 4)
1. Implement `POST /api/matches/:id/predictions`:
   * Lock check: reject with `409 Conflict` if `currentInnings > innings` or `currentOver >= over`.
   * Duplicate check: rely on DB `UNIQUE(match_id, user_id, innings, over_no)` and catch error code `23505`.
2. Trigger `scoreOver(matchId, innings, overNo)` automatically on the 6th legal ball:
   * Exact bucket = `10` pts, adjacent bucket = `3` pts, otherwise `0` pts.
3. Implement `GET /api/matches/:id/leaderboard`.
4. Implement `POST /api/matches/:id/chat` with Redis sliding window (`5 messages / 10 seconds` → `429`) and Gemini abuse moderation (`422`).

### Phase 5: Grounded AI Features (Day 5)
1. **Async Ball Commentary:** Trigger Gemini immediately after Redis publish; update `balls.commentary` and broadcast `{ type: "commentary", seq, text }`.
2. **Ask the Match (`/ask`):**
   * Compute verified stats in SQL/TypeScript first (`topScorer`, `topWicketTaker`, `currentRunRate`, `boundaries`, `recentOvers`).
   * Pass that JSON as `MATCH_FACTS` to Gemini with strict refusal instructions for anything missing from the snapshot.
3. *(Good to Have G2)* Generate a 3-highlight AI innings summary when an innings ends.

### Phase 6: Mobile-First UI, Polish & Bonus (Day 6)
1. Build responsive tabs: **Live Score & Ball Feed**, **Predict & Leaderboard**, **Fan Chat**, **Ask the Match**.
2. Add loading skeletons, empty states, error banners, and reconnect status indicator (`Live` / `Reconnecting...` / `Syncing missed balls`).
3. Add accessibility basics (`aria-live="polite"` on the scoreboard, keyboard navigation, focus rings).
4. Optional Bonus (+30 pts): PWA manifest + offline scorecard cache, browser `SpeechRecognition` voice input for "Ask the Match", and wicket push notifications.

---

## 5. Evaluation & Walkthrough Preparation

### How a reconnecting fan gets missed balls
The client persists the highest `seq` it has processed. Upon reconnect, it opens `/ws?matchId=demo&since=<lastSeq>`. The server sets `replaying = true`, buffers any live Redis pub/sub events arriving during the query, fetches `seq > since ORDER BY seq ASC` from PostgreSQL, sends them sequentially, and finally drains the buffer while skipping any `seq <= lastSeq`.

### How we stop the AI from inventing stats
The LLM **never** calculates cricket stats. Deterministic SQL/TypeScript code computes exact totals, strike rates, overs, wickets, and leaders. The LLM acts strictly as a natural-language layer over verified JSON (`MATCH_FACTS`), instructed to refuse any question that cannot be answered from that payload.

### What breaks first at 100,000 fans
1. **Single-node WebSocket connection/memory limits** → Solved by horizontal scaling behind a load balancer with Redis Pub/Sub (G1).
2. **Reconnect thundering herd hitting PostgreSQL** → Solved by caching the last ~120 deliveries in a Redis Sorted Set/List for fast in-memory replay and adding exponential backoff with jitter on client reconnects.