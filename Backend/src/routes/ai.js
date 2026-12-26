import { Router } from "express";
import { z } from "zod";
import { getCollections } from "../db/mongo.js";
import { AppError } from "../lib/errors.js";
import { optionalAuth } from "../middleware/auth.js";
import { checkSlidingWindowRateLimit } from "../realtime/rateLimiter.js";
import { askTheMatch } from "../services/matchAi.js";

const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, "Please ask a question (at least 2 characters)")
    .max(400, "Question is too long (max 400 characters)"),
});

export const aiRouter = Router();

aiRouter.post("/:id/ask", optionalAuth, async (req, res) => {
  const matchId = req.params.id;
  const { question } = askSchema.parse(req.body);

  const actorKey = req.user?.sub || req.ip || "anonymous";
  const rate = await checkSlidingWindowRateLimit(`ask:${matchId}:${actorKey}`, {
    limit: 10,
    windowMs: 60_000,
  });

  if (!rate.allowed) {
    res.setHeader("Retry-After", String(rate.retryAfterSec));
    res.status(429).json({
      error: `Too many questions. Wait ${rate.retryAfterSec}s before asking again.`,
      code: "RATE_LIMITED",
    });
    return;
  }

  const { matches, balls } = await getCollections();
  const match = await matches.findOne({ _id: matchId });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const epoch = match.match_epoch ?? 1;
  const epochBalls = await balls
    .find({ match_id: matchId, epoch })
    .sort({ seq: 1 })
    .toArray();

  const { answer, source, facts } = await askTheMatch(match, epochBalls, question);

  res.status(200).json({
    answer,
    source,
    factsSnapshot: {
      epoch: facts.epoch,
      lastSeq: facts.lastSeq,
      currentInnings: facts.currentInnings,
      score: `${facts.totalRuns}/${facts.wickets}`,
      overs: facts.overs,
      runRate: facts.runRate,
    },
  });
});

aiRouter.get("/:id/summary", async (req, res) => {
  const { matches } = await getCollections();
  const match = await matches.findOne({ _id: req.params.id });
  if (!match) {
    throw new AppError(
      404,
      `Match '${req.params.id}' not found`,
      "MATCH_NOT_FOUND"
    );
  }

  res.status(200).json({
    matchId: match._id,
    summary: match.latest_summary || null,
  });
});
