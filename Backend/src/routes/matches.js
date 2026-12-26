import { Router } from "express";
import { z } from "zod";
import { getCollections } from "../db/mongo.js";
import { AppError } from "../lib/errors.js";
import { computeScorecard } from "../lib/scorecard.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import {
  getMatchSnapshot,
  serializeBall,
  serializeMatch,
  simulateMatchBalls,
} from "../services/matchEngine.js";
import { fetchExternalLiveMatches } from "../services/externalFeed.js";

const simulateBodySchema = z.object({
  count: z.coerce.number().int().min(1).max(50).default(1),
});

function parseNonNegativeInt(raw, fieldName, fallback) {
  if (raw === undefined || raw === "") return fallback;
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
    throw new AppError(
      400,
      `Query parameter '${fieldName}' must be a non-negative integer`,
      "INVALID_QUERY"
    );
  }
  return Number.parseInt(raw, 10);
}

export const matchesRouter = Router();

matchesRouter.get("/", async (_req, res) => {
  const { matches, balls } = await getCollections();
  const matchDocs = await matches.find({}).sort({ _id: 1 }).toArray();

  const enriched = await Promise.all(
    matchDocs.map(async (doc) => {
      const epoch = doc.match_epoch ?? 1;
      const epochBalls = await balls
        .find({ match_id: doc._id, epoch })
        .sort({ seq: 1 })
        .toArray();
      const scorecard = computeScorecard(epochBalls, doc);
      return serializeMatch(doc, scorecard);
    })
  );

  res.status(200).json({ matches: enriched });
});

matchesRouter.get("/external", async (_req, res) => {
  const result = await fetchExternalLiveMatches();
  res.status(200).json(result);
});

matchesRouter.get("/:id", async (req, res) => {
  const snapshot = await getMatchSnapshot(req.params.id);
  res.status(200).json(snapshot);
});

matchesRouter.get("/:id/balls", async (req, res) => {
  const since = parseNonNegativeInt(req.query.since, "since", 0);
  const limit = Math.min(
    500,
    Math.max(1, parseNonNegativeInt(req.query.limit, "limit", 200))
  );

  const { matches, balls } = await getCollections();
  const match = await matches.findOne({ _id: req.params.id });
  if (!match) {
    throw new AppError(
      404,
      `Match '${req.params.id}' not found`,
      "MATCH_NOT_FOUND"
    );
  }

  // When since === 0 return the current match epoch; when since > 0 return every
  // ball strictly after `since` so reconnect replay catches epoch transitions too.
  const filter =
    since > 0
      ? { match_id: match._id, seq: { $gt: since } }
      : { match_id: match._id, epoch: match.match_epoch ?? 1 };

  const ballDocs = await balls
    .find(filter)
    .sort({ seq: 1 })
    .limit(limit)
    .toArray();

  res.status(200).json({
    matchId: match._id,
    epoch: match.match_epoch ?? 1,
    lastSeq: match.last_seq,
    balls: ballDocs.map(serializeBall),
  });
});

matchesRouter.post(
  "/:id/simulate",
  requireAuth,
  requireRole("admin"),
  async (req, res) => {
    const parsed = simulateBodySchema.parse(req.body ?? {});
    const result = await simulateMatchBalls(req.params.id, parsed.count);
    res.status(200).json(result);
  }
);
