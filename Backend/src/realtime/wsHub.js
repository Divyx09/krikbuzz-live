import { WebSocket, WebSocketServer } from "ws";
import { getCollections } from "../db/mongo.js";
import { onBallCommitted, serializeBall } from "../services/matchEngine.js";
import { getPubSubMode, publishChannel, subscribeChannel } from "./pubsub.js";

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_REPLAY_BATCH = 500;

let activeClients = 0;

export function getWsStats() {
  return {
    connectedClients: activeClients,
    pubsubMode: getPubSubMode(),
  };
}

export function matchChannel(matchId) {
  return `match:${matchId}`;
}

export async function publishMatchEvent(matchId, event) {
  await publishChannel(matchChannel(matchId), {
    ...event,
    matchId,
    publishedAt: Date.now(),
  });
}

/**
 * Pure buffer-while-replaying state machine.
 * Guarantees:
 *   1. Zero gaps: live events arriving during DB replay are buffered.
 *   2. Zero duplicates: buffered `ball` events with seq <= lastBallSeq are skipped.
 *   3. No dropped patches: non-ball events (e.g. `commentary` sharing a ball's seq)
 *      are ALWAYS delivered in order after replay finishes.
 */
export function createReplayController({ initialSeq = 0, send }) {
  let replaying = true;
  let lastBallSeq = initialSeq;
  const buffer = [];

  function deliver(event) {
    if (event.type === "ball") {
      if (typeof event.seq === "number" && event.seq <= lastBallSeq) {
        return false;
      }
      if (typeof event.seq === "number") {
        lastBallSeq = event.seq;
      }
    }
    send(event);
    return true;
  }

  return {
    onLiveEvent(event) {
      if (replaying) {
        buffer.push(event);
        return;
      }
      deliver(event);
    },
    sendReplayedBall(event) {
      return deliver(event);
    },
    finishReplay() {
      replaying = false;
      while (buffer.length > 0) {
        const next = buffer.shift();
        deliver(next);
      }
      return lastBallSeq;
    },
    getLastBallSeq() {
      return lastBallSeq;
    },
  };
}

function parseSinceParam(raw) {
  if (raw === null || raw === "") return { ok: true, value: null };
  if (!/^\d+$/.test(raw)) return { ok: false, value: null };
  return { ok: true, value: Number.parseInt(raw, 10) };
}

function safeSend(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function defaultLoadMatch(matchId) {
  const { matches } = await getCollections();
  return matches.findOne({ _id: matchId });
}

async function defaultLoadBallsSince(matchId, since) {
  const { balls } = await getCollections();
  const docs = await balls
    .find({ match_id: matchId, seq: { $gt: since } })
    .sort({ seq: 1 })
    .limit(MAX_REPLAY_BATCH)
    .toArray();
  return docs.map(serializeBall);
}

export function attachWebSocketHub(server, options = {}) {
  const loadMatch = options.loadMatch ?? defaultLoadMatch;
  const loadBallsSince = options.loadBallsSince ?? defaultLoadBallsSince;
  const hookSimulator = options.hookSimulator ?? true;

  const wss = new WebSocketServer({ server, path: "/ws" });
  const channelSubscribers = new Map();

  let unsubscribeSimulator = null;
  if (hookSimulator) {
    unsubscribeSimulator = onBallCommitted(
      async (serializedBall, matchDoc, scorecard) => {
        await publishMatchEvent(serializedBall.matchId, {
          type: "ball",
          seq: serializedBall.seq,
          epoch: serializedBall.epoch,
          data: serializedBall,
          scorecard,
          matchLastSeq: matchDoc.last_seq,
        });
      }
    );
  }

  async function addSubscriber(matchId, handler) {
    let entry = channelSubscribers.get(matchId);
    if (!entry) {
      const handlers = new Set();
      const unsub = await subscribeChannel(matchChannel(matchId), (event) => {
        for (const fn of handlers) fn(event);
      });
      entry = { handlers, unsub };
      channelSubscribers.set(matchId, entry);
    }
    entry.handlers.add(handler);

    return async () => {
      const current = channelSubscribers.get(matchId);
      if (!current) return;
      current.handlers.delete(handler);
      if (current.handlers.size === 0) {
        channelSubscribers.delete(matchId);
        await current.unsub();
      }
    };
  }

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();

  wss.on("connection", async (ws, req) => {
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });

    activeClients += 1;
    let cleanupSubscription = null;
    let closed = false;

    ws.on("close", () => {
      closed = true;
      activeClients = Math.max(0, activeClients - 1);
      if (cleanupSubscription) {
        void cleanupSubscription();
        cleanupSubscription = null;
      }
    });

    ws.on("error", () => {
      // Handled via close cleanup.
    });

    try {
      const url = new URL(req.url || "/ws", "http://localhost");
      const matchId = (url.searchParams.get("matchId") || "demo").trim();
      const sinceResult = parseSinceParam(url.searchParams.get("since"));

      if (!sinceResult.ok) {
        safeSend(ws, {
          type: "error",
          code: "INVALID_SINCE",
          error: "Query parameter 'since' must be a non-negative integer",
        });
        ws.close(4400, "Invalid since parameter");
        return;
      }

      const match = await loadMatch(matchId);
      if (!match) {
        safeSend(ws, {
          type: "error",
          code: "MATCH_NOT_FOUND",
          error: `Match '${matchId}' not found`,
        });
        ws.close(4404, "Match not found");
        return;
      }

      if (closed) return;

      const since = sinceResult.value;
      const controller = createReplayController({
        initialSeq: since ?? match.last_seq ?? 0,
        send: (event) => safeSend(ws, event),
      });

      // Step 1: Subscribe FIRST while buffering so zero mid-replay balls can be missed.
      cleanupSubscription = await addSubscriber(matchId, (event) => {
        controller.onLiveEvent(event);
      });

      if (closed) {
        await cleanupSubscription();
        cleanupSubscription = null;
        return;
      }

      safeSend(ws, {
        type: "connected",
        matchId,
        lastSeq: match.last_seq ?? 0,
        epoch: match.match_epoch ?? 1,
        pubsubMode: getPubSubMode(),
      });

      // Step 2: Replay missed balls strictly in ascending seq order.
      if (since !== null) {
        const missed = await loadBallsSince(matchId, since);
        if (closed) return;

        safeSend(ws, {
          type: "replay_start",
          matchId,
          since,
          count: missed.length,
        });

        for (const ball of missed) {
          controller.sendReplayedBall({
            type: "ball",
            seq: ball.seq,
            epoch: ball.epoch,
            matchId,
            data: ball,
            replayed: true,
          });
        }

        // Step 3: Drain buffer cleanly (skipping duplicate ball seqs only).
        const finalSeq = controller.finishReplay();
        safeSend(ws, {
          type: "replay_end",
          matchId,
          lastSeq: finalSeq,
        });
      } else {
        controller.finishReplay();
      }
    } catch (err) {
      console.error("[wsHub] connection error:", err);
      safeSend(ws, {
        type: "error",
        code: "INTERNAL_ERROR",
        error: "WebSocket initialization failed",
      });
      ws.close(1011, "Internal error");
    }
  });

  return {
    wss,
    async close() {
      clearInterval(heartbeat);
      if (unsubscribeSimulator) {
        unsubscribeSimulator();
        unsubscribeSimulator = null;
      }
      for (const ws of wss.clients) {
        ws.terminate();
      }
      await new Promise((resolve) => wss.close(() => resolve()));
      for (const [, entry] of channelSubscribers) {
        await entry.unsub();
      }
      channelSubscribers.clear();
    },
  };
}
