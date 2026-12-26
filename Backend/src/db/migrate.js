import { closeDb, getCollections } from "./mongo.js";

async function ensureIndexes() {
  const { users, balls, predictions, chatMessages } = await getCollections();

  await users.createIndex({ email: 1 }, { unique: true, name: "uniq_users_email" });
  console.log("[migrate] Index ensured: users.uniq_users_email");

  await balls.createIndex(
    { match_id: 1, seq: 1 },
    { unique: true, name: "uniq_balls_match_seq" }
  );
  await balls.createIndex(
    { match_id: 1, innings: 1, over_no: 1 },
    { name: "idx_balls_match_innings_over" }
  );
  await balls.createIndex(
    { match_id: 1, epoch: 1, seq: 1 },
    { name: "idx_balls_match_epoch_seq" }
  );
  console.log("[migrate] Indexes ensured: balls");

  try {
    const existingPredIndexes = await predictions.indexes();
    const legacyPredIdx = existingPredIndexes.find(
      (idx) => idx.name === "uniq_predictions_user_over"
    );
    if (legacyPredIdx && !("epoch" in (legacyPredIdx.key || {}))) {
      await predictions.dropIndex("uniq_predictions_user_over");
      console.log("[migrate] Dropped legacy index: predictions.uniq_predictions_user_over");
    }
  } catch (err) {
    // Fresh databases do not have the collection yet (NamespaceNotFound = 26).
    if (err?.code !== 26) throw err;
  }

  await predictions.createIndex(
    { match_id: 1, epoch: 1, user_id: 1, innings: 1, over_no: 1 },
    { unique: true, name: "uniq_predictions_user_over" }
  );
  await predictions.createIndex(
    { match_id: 1, user_id: 1 },
    { name: "idx_predictions_match_user" }
  );
  console.log("[migrate] Indexes ensured: predictions");

  await chatMessages.createIndex(
    { match_id: 1, created_at: -1 },
    { name: "idx_chat_messages_match_created" }
  );
  console.log("[migrate] Index ensured: chat_messages");

  console.log("[migrate] MongoDB collections and indexes are up to date.");
}

ensureIndexes()
  .catch((err) => {
    console.error("[migrate] Failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
