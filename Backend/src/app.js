import cors from "cors";
import express from "express";
import helmet from "helmet";
import { corsOrigins } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { aiRouter } from "./routes/ai.js";
import { authRouter } from "./routes/auth.js";
import { chatRouter } from "./routes/chat.js";
import { healthRouter } from "./routes/health.js";
import { matchesRouter } from "./routes/matches.js";
import { predictionsRouter } from "./routes/predictions.js";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow server-to-server, curl, and same-origin requests with no Origin header.
        if (!origin || corsOrigins.includes("*") || corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: "64kb" }));

  app.get("/", (_req, res) => {
    res.status(200).json({
      name: "Krikbuzz Live API",
      status: "ok",
      endpoints: {
        health: "/api/health",
        ready: "/api/health/ready",
        signup: "POST /api/auth/signup",
        login: "POST /api/auth/login",
        me: "GET /api/auth/me",
        matches: "GET /api/matches",
        externalMatches: "GET /api/matches/external",
        matchDetail: "GET /api/matches/:id",
        matchBalls: "GET /api/matches/:id/balls?since=<seq>",
        simulate: "POST /api/matches/:id/simulate (admin)",
        predictions: "POST /api/matches/:id/predictions (auth)",
        myPredictions: "GET /api/matches/:id/predictions/me (auth)",
        leaderboard: "GET /api/matches/:id/leaderboard",
        chatHistory: "GET /api/matches/:id/chat",
        chatPost: "POST /api/matches/:id/chat (auth)",
        ask: "POST /api/matches/:id/ask",
        summary: "GET /api/matches/:id/summary",
      },
    });
  });

  app.use("/api", healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/matches", matchesRouter);
  app.use("/api/matches", predictionsRouter);
  app.use("/api/matches", chatRouter);
  app.use("/api/matches", aiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
