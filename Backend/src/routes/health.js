import { Router } from "express";
import { pingDb } from "../db/mongo.js";
import { getWsStats } from "../realtime/wsHub.js";

export const healthRouter = Router();

healthRouter.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

healthRouter.get("/health/ready", async (_req, res) => {
  try {
    const ok = await pingDb();
    const ws = getWsStats();
    res.status(ok ? 200 : 503).json({
      status: ok ? "ok" : "degraded",
      database: ok ? "connected" : "disconnected",
      pubsub: ws.pubsubMode,
      wsClients: ws.connectedClients,
    });
  } catch {
    res.status(503).json({ status: "degraded", database: "disconnected" });
  }
});
