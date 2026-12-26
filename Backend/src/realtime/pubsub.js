import { EventEmitter } from "node:events";
import Redis from "ioredis";
import { env } from "../config/env.js";

const localBus = new EventEmitter();
localBus.setMaxListeners(0);

let mode = "memory"; // "redis" | "memory"
let pubClient = null;
let subClient = null;
let initPromise = null;

function createRedisClient() {
  return new Redis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 2_000,
    retryStrategy: () => null,
  });
}

export async function initPubSub(forceMode) {
  if (initPromise && !forceMode) return initPromise;

  const targetMode = forceMode ?? env.REDIS_ENABLED;
  if (targetMode === "false" || targetMode === "memory") {
    mode = "memory";
    return { mode };
  }

  initPromise = (async () => {
    const pub = createRedisClient();
    const sub = createRedisClient();

    pub.on("error", () => {});
    sub.on("error", () => {});

    try {
      await Promise.all([pub.connect(), sub.connect()]);
      await pub.ping();

      sub.on("message", (channel, message) => {
        try {
          const parsed = JSON.parse(message);
          localBus.emit(channel, parsed);
        } catch (err) {
          console.error("[pubsub] Failed to parse Redis message:", err);
        }
      });

      pubClient = pub;
      subClient = sub;
      mode = "redis";
      console.log(`[pubsub] Connected to Redis Pub/Sub at ${env.REDIS_URL}`);
    } catch (err) {
      pub.disconnect();
      sub.disconnect();
      if (targetMode === "true") {
        throw err;
      }
      mode = "memory";
      console.warn(
        `[pubsub] Redis unavailable (${err.message || "connection failed"}). Using in-memory single-instance fallback.`
      );
    }

    return { mode };
  })();

  return initPromise;
}

export function getPubSubMode() {
  return mode;
}

export function getRedisClient() {
  return mode === "redis" && pubClient ? pubClient : null;
}

export async function publishChannel(channel, payload) {
  if (mode === "redis" && pubClient) {
    await pubClient.publish(channel, JSON.stringify(payload));
    return;
  }
  localBus.emit(channel, payload);
}

export async function subscribeChannel(channel, handler) {
  const needsRedisSub =
    mode === "redis" && subClient && localBus.listenerCount(channel) === 0;

  localBus.on(channel, handler);

  if (needsRedisSub) {
    try {
      await subClient.subscribe(channel);
    } catch (err) {
      localBus.off(channel, handler);
      throw err;
    }
  }

  return async () => {
    localBus.off(channel, handler);
    if (mode === "redis" && subClient && localBus.listenerCount(channel) === 0) {
      try {
        await subClient.unsubscribe(channel);
      } catch {
        // Ignore unsubscribe failures during shutdown.
      }
    }
  };
}

export async function closePubSub() {
  localBus.removeAllListeners();
  if (pubClient) {
    pubClient.disconnect();
    pubClient = null;
  }
  if (subClient) {
    subClient.disconnect();
    subClient = null;
  }
  mode = "memory";
  initPromise = null;
}
