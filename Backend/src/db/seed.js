import { env } from "../config/env.js";
import { hashPassword } from "../lib/auth.js";
import { closeDb, getCollections } from "./mongo.js";

async function seed() {
  const adminEmail = env.ADMIN_EMAIL.trim().toLowerCase();
  const passwordHash = await hashPassword(env.ADMIN_PASSWORD);

  if (env.ADMIN_PASSWORD === "ChangeMeAdmin123!") {
    console.warn(
      "[seed] Using default ADMIN_PASSWORD. Set ADMIN_PASSWORD in .env for non-local environments."
    );
  }

  const { users, matches } = await getCollections();
  const now = new Date();

  await users.updateOne(
    { email: adminEmail },
    {
      $set: {
        name: env.ADMIN_NAME,
        role: "admin",
      },
      $setOnInsert: {
        email: adminEmail,
        password_hash: passwordHash,
        created_at: now,
      },
    },
    { upsert: true }
  );

  await matches.updateOne(
    { _id: "demo" },
    {
      $setOnInsert: {
        _id: "demo",
        title: "Mumbai Strikers vs Chennai Kings",
        team_a: "Mumbai Strikers",
        team_b: "Chennai Kings",
        status: "live",
        current_innings: 1,
        max_overs: 20,
        last_seq: 0,
        match_epoch: 1,
        batting_team: "Mumbai Strikers",
        bowling_team: "Chennai Kings",
        target_runs: null,
        updated_at: now,
      },
    },
    { upsert: true }
  );

  console.log(`[seed] Admin ensured: ${adminEmail}`);
  console.log("[seed] Demo match ensured: demo");
}

seed()
  .catch((err) => {
    console.error("[seed] Failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
