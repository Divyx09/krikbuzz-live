import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getCollections, isDuplicateKeyError } from "../db/mongo.js";
import { AppError } from "../lib/errors.js";
import {
  PREDICTION_BUCKETS,
  bucketForRuns,
  getNextOpenOver,
  isOverLocked,
  scorePrediction,
} from "../lib/predictions.js";
import { requireAuth } from "../middleware/auth.js";
import { publishMatchEvent } from "../realtime/wsHub.js";

const createPredictionSchema = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(0).max(50),
  bucket: z.enum(PREDICTION_BUCKETS),
});

function serializePrediction(doc) {
  return {
    id: doc._id ? doc._id.toHexString() : undefined,
    matchId: doc.match_id,
    epoch: doc.epoch ?? 1,
    innings: doc.innings,
    over: doc.over_no,
    bucket: doc.bucket,
    actualRuns: doc.actual_runs ?? null,
    actualBucket: doc.actual_bucket ?? null,
    pointsAwarded: doc.points_awarded ?? null,
    createdAt:
      doc.created_at instanceof Date
        ? doc.created_at.toISOString()
        : String(doc.created_at),
  };
}

export async function scoreOver({ matchId, epoch, innings, overNo }) {
  const { balls, predictions } = await getCollections();
  const overBalls = await balls
    .find({
      match_id: matchId,
      epoch,
      innings,
      over_no: overNo,
    })
    .toArray();

  const actualRuns = overBalls.reduce(
    (sum, b) => sum + (b.runs_off_bat || 0) + (b.extras || 0),
    0
  );
  const actualBucket = bucketForRuns(actualRuns);

  const pending = await predictions
    .find({
      match_id: matchId,
      epoch,
      innings,
      over_no: overNo,
      points_awarded: null,
    })
    .toArray();

  if (pending.length === 0) {
    return { scoredCount: 0, actualRuns, actualBucket };
  }

  let scoredCount = 0;
  for (const pred of pending) {
    const points = scorePrediction(pred.bucket, actualRuns);
    const res = await predictions.updateOne(
      { _id: pred._id, points_awarded: null },
      {
        $set: {
          points_awarded: points,
          actual_runs: actualRuns,
          actual_bucket: actualBucket,
          scored_at: new Date(),
        },
      }
    );
    if (res.modifiedCount > 0) scoredCount += 1;
  }

  await publishMatchEvent(matchId, {
    type: "leaderboard_updated",
    epoch,
    innings,
    overNo,
    actualRuns,
    actualBucket,
    scoredCount,
  });

  return { scoredCount, actualRuns, actualBucket };
}

export const predictionsRouter = Router();

predictionsRouter.post("/:id/predictions", requireAuth, async (req, res) => {
  const matchId = req.params.id;
  const input = createPredictionSchema.parse(req.body);
  const userIdStr = req.user.sub;

  if (!ObjectId.isValid(userIdStr)) {
    throw new AppError(401, "Invalid authentication token", "INVALID_TOKEN");
  }

  const { matches, balls, predictions } = await getCollections();
  const match = await matches.findOne({ _id: matchId });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  if (input.over >= match.max_overs) {
    throw new AppError(
      400,
      `Over must be between 0 and ${match.max_overs - 1}`,
      "INVALID_OVER"
    );
  }

  const epoch = match.match_epoch ?? 1;
  const inningsBalls = await balls
    .find({ match_id: matchId, epoch, innings: input.innings })
    .toArray();

  if (
    isOverLocked({
      currentInnings: match.current_innings,
      inningsBalls,
      innings: input.innings,
      overNo: input.over,
    })
  ) {
    throw new AppError(
      409,
      `Over ${input.over + 1} (innings ${input.innings}) has already started and is locked`,
      "OVER_LOCKED"
    );
  }

  const doc = {
    match_id: matchId,
    epoch,
    user_id: new ObjectId(userIdStr),
    user_name: req.user.name,
    innings: input.innings,
    over_no: input.over,
    bucket: input.bucket,
    points_awarded: null,
    actual_runs: null,
    actual_bucket: null,
    created_at: new Date(),
  };

  try {
    const result = await predictions.insertOne(doc);
    res.status(201).json({
      prediction: serializePrediction({ ...doc, _id: result.insertedId }),
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw new AppError(
        409,
        `You already submitted a prediction for Over ${input.over + 1}`,
        "DUPLICATE_PREDICTION"
      );
    }
    throw err;
  }
});

predictionsRouter.get("/:id/predictions/me", requireAuth, async (req, res) => {
  const matchId = req.params.id;
  const userIdStr = req.user.sub;

  if (!ObjectId.isValid(userIdStr)) {
    throw new AppError(401, "Invalid authentication token", "INVALID_TOKEN");
  }

  const { matches, balls, predictions } = await getCollections();
  const match = await matches.findOne({ _id: matchId });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const epoch = match.match_epoch ?? 1;
  const inningsBalls = await balls
    .find({ match_id: matchId, epoch, innings: match.current_innings })
    .toArray();
  const nextOpenOver = getNextOpenOver({
    currentInnings: match.current_innings,
    inningsBalls,
    maxOvers: match.max_overs,
  });

  const docs = await predictions
    .find({ match_id: matchId, user_id: new ObjectId(userIdStr) })
    .sort({ created_at: -1 })
    .limit(50)
    .toArray();

  res.status(200).json({
    matchId,
    epoch,
    currentInnings: match.current_innings,
    nextOpenOver,
    predictions: docs.map(serializePrediction),
  });
});

predictionsRouter.get("/:id/leaderboard", async (req, res) => {
  const matchId = req.params.id;
  const { matches, predictions } = await getCollections();
  const match = await matches.findOne({ _id: matchId });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const rows = await predictions
    .aggregate([
      { $match: { match_id: matchId } },
      {
        $group: {
          _id: "$user_id",
          totalPoints: { $sum: { $ifNull: ["$points_awarded", 0] } },
          predictionsCount: { $sum: 1 },
          scoredCount: {
            $sum: { $cond: [{ $ne: ["$points_awarded", null] }, 1, 0] },
          },
          exactHits: {
            $sum: { $cond: [{ $eq: ["$points_awarded", 10] }, 1, 0] },
          },
          adjacentHits: {
            $sum: { $cond: [{ $eq: ["$points_awarded", 3] }, 1, 0] },
          },
          fallbackName: { $first: "$user_name" },
        },
      },
      {
        $lookup: {
          from: "users",
          localField: "_id",
          foreignField: "_id",
          as: "userDoc",
        },
      },
      {
        $project: {
          _id: 0,
          userId: { $toString: "$_id" },
          name: {
            $ifNull: [{ $arrayElemAt: ["$userDoc.name", 0] }, "$fallbackName"],
          },
          totalPoints: 1,
          predictionsCount: 1,
          scoredCount: 1,
          exactHits: 1,
          adjacentHits: 1,
        },
      },
      {
        $sort: {
          totalPoints: -1,
          exactHits: -1,
          scoredCount: -1,
          name: 1,
        },
      },
      { $limit: 50 },
    ])
    .toArray();

  res.status(200).json({
    matchId,
    leaderboard: rows.map((row, idx) => ({
      rank: idx + 1,
      ...row,
    })),
  });
});
