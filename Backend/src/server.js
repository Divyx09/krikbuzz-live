import http from "node:http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { closeDb, getCollections } from "./db/mongo.js";
import { closePubSub, initPubSub } from "./realtime/pubsub.js";
import { attachWebSocketHub } from "./realtime/wsHub.js";
import { scoreOver } from "./routes/predictions.js";
import {
  createInningsSummary,
  generateBallCommentaryAsync,
} from "./services/matchAi.js";
import {
  onBallCommitted,
  startDemoSimulator,
  stopDemoSimulator,
} from "./services/matchEngine.js";
import {
  startExternalFeedPoller,
  stopExternalFeedPoller,
} from "./services/externalFeed.js";

const app = createApp();
const server = http.createServer(app);
let wsHub = null;
let unsubscribeScorer = null;
let unsubscribeCommentary = null;

async function start() {
  await initPubSub();
  wsHub = attachWebSocketHub(server);

  // Automatically score pending predictions & generate G2 innings summary on key milestones.
  unsubscribeScorer = onBallCommitted(async (ball, matchDoc, scorecard) => {
    if (ball.isLegal && ball.ballInOver === 6) {
      await scoreOver({
        matchId: ball.matchId,
        epoch: ball.epoch,
        innings: ball.innings,
        overNo: ball.overNo,
      });
    }

    const maxLegalBalls = (matchDoc.max_overs ?? 20) * 6;
    const inningsDone =
      scorecard.legalBalls >= maxLegalBalls ||
      scorecard.wickets >= 10 ||
      Boolean(scorecard.result);

    if (inningsDone) {
      const { balls } = await getCollections();
      const epochBalls = await balls
        .find({ match_id: ball.matchId, epoch: ball.epoch })
        .sort({ seq: 1 })
        .toArray();
      await createInningsSummary({
        match: matchDoc,
        innings: ball.innings,
        epochBalls,
      });
    }
  });

  // Non-blocking async commentary: runs strictly AFTER hot-path WS broadcast!
  unsubscribeCommentary = onBallCommitted((ball) => {
    setImmediate(() => {
      generateBallCommentaryAsync(ball).catch((err) => {
        console.error("[ai] commentary error:", err.message || err);
      });
    });
  });

  server.listen(env.PORT, "0.0.0.0", () => {
    console.log(
      `[server] Krikbuzz Live API + WS listening on http://0.0.0.0:${env.PORT} (${env.NODE_ENV})`
    );
    if (env.SIMULATOR_ENABLED && env.NODE_ENV !== "test") {
      startDemoSimulator(env.SIMULATOR_INTERVAL_MS);
    }
    if (env.NODE_ENV !== "test") {
      startExternalFeedPoller();
    }
  });
}

async function shutdown(signal) {
  console.log(`[server] Received ${signal}, shutting down...`);
  stopDemoSimulator();
  stopExternalFeedPoller();
  if (unsubscribeScorer) {
    unsubscribeScorer();
    unsubscribeScorer = null;
  }
  if (unsubscribeCommentary) {
    unsubscribeCommentary();
    unsubscribeCommentary = null;
  }
  if (wsHub) {
    await wsHub.close();
  }
  server.close(async () => {
    try {
      await closePubSub();
      await closeDb();
    } finally {
      process.exit(0);
    }
  });

  setTimeout(() => {
    console.error("[server] Forced shutdown after timeout.");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

start().catch((err) => {
  console.error("[server] Failed to start:", err);
  process.exit(1);
});
