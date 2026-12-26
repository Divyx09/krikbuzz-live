import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getCollections } from "../db/mongo.js";
import { AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { checkSlidingWindowRateLimit } from "../realtime/rateLimiter.js";
import { publishMatchEvent } from "../realtime/wsHub.js";
import { moderateChatMessage } from "../services/moderation.js";

const chatBodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(280, "Message must be at most 280 characters"),
});

function serializeChat(doc) {
  return {
    id: doc._id ? doc._id.toHexString() : undefined,
    matchId: doc.match_id,
    userId: doc.user_id ? doc.user_id.toHexString() : undefined,
    userName: doc.user_name || "Fan",
    text: doc.text,
    createdAt:
      doc.created_at instanceof Date
        ? doc.created_at.toISOString()
        : String(doc.created_at),
  };
}

export const chatRouter = Router();

chatRouter.get("/:id/chat", async (req, res) => {
  const matchId = req.params.id;
  const rawLimit = req.query.limit;
  const limit =
    typeof rawLimit === "string" && /^\d+$/.test(rawLimit)
      ? Math.min(100, Math.max(1, Number.parseInt(rawLimit, 10)))
      : 50;

  const { matches, chatMessages } = await getCollections();
  const match = await matches.findOne({ _id: matchId });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const docs = await chatMessages
    .find({ match_id: matchId })
    .sort({ created_at: -1 })
    .limit(limit)
    .toArray();

  // Return chronologically (oldest → newest) for chat UI rendering.
  res.status(200).json({
    matchId,
    messages: docs.reverse().map(serializeChat),
  });
});

chatRouter.post("/:id/chat", requireAuth, async (req, res) => {
  const matchId = req.params.id;
  const { text } = chatBodySchema.parse(req.body);
  const userIdStr = req.user.sub;

  if (!ObjectId.isValid(userIdStr)) {
    throw new AppError(401, "Invalid authentication token", "INVALID_TOKEN");
  }

  const { matches, chatMessages } = await getCollections();
  const match = await matches.findOne({ _id: matchId });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  // Sliding-window rate limit: max 5 messages per 10 seconds per user per match.
  const rate = await checkSlidingWindowRateLimit(`chat:${matchId}:${userIdStr}`, {
    limit: 5,
    windowMs: 10_000,
  });

  if (!rate.allowed) {
    res.setHeader("Retry-After", String(rate.retryAfterSec));
    res.status(429).json({
      error: `Rate limit exceeded. Wait ${rate.retryAfterSec}s before sending another message.`,
      code: "RATE_LIMITED",
      retryAfterSec: rate.retryAfterSec,
    });
    return;
  }

  // Abuse moderation (rules + Gemini when configured).
  const mod = await moderateChatMessage(text);
  if (mod.flagged) {
    res.status(422).json({
      error: "Message blocked",
      code: "MESSAGE_BLOCKED",
      reason: mod.reason || "Message violates community guidelines",
    });
    return;
  }

  const doc = {
    match_id: matchId,
    user_id: new ObjectId(userIdStr),
    user_name: req.user.name,
    text,
    created_at: new Date(),
  };

  const result = await chatMessages.insertOne(doc);
  const message = serializeChat({ ...doc, _id: result.insertedId });

  await publishMatchEvent(matchId, {
    type: "chat",
    data: message,
  });

  res.status(201).json({ message });
});
