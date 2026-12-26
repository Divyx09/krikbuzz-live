import { MongoClient } from "mongodb";
import { env } from "../config/env.js";

let client = null;
let dbInstance = null;
let connectPromise = null;

function resolveDbName() {
  if (env.MONGODB_DB_NAME) return env.MONGODB_DB_NAME;
  try {
    const url = new URL(env.MONGODB_URI);
    const dbFromPath = url.pathname.replace(/^\//, "").trim();
    return dbFromPath || "krikbuzz";
  } catch {
    return "krikbuzz";
  }
}

export async function connectDb() {
  if (dbInstance) return dbInstance;
  if (connectPromise) return connectPromise;

  connectPromise = (async () => {
    const mongoClient = new MongoClient(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 5_000,
      maxPoolSize: 20,
    });
    await mongoClient.connect();
    client = mongoClient;
    dbInstance = mongoClient.db(resolveDbName());
    return dbInstance;
  })();

  try {
    return await connectPromise;
  } catch (err) {
    connectPromise = null;
    throw err;
  }
}

export async function getDb() {
  return connectDb();
}

export async function pingDb() {
  const db = await connectDb();
  const result = await db.command({ ping: 1 });
  return result.ok === 1;
}

export async function getCollections() {
  const db = await getDb();
  return {
    users: db.collection("users"),
    matches: db.collection("matches"),
    balls: db.collection("balls"),
    predictions: db.collection("predictions"),
    chatMessages: db.collection("chat_messages"),
  };
}

export function isDuplicateKeyError(err) {
  return typeof err === "object" && err !== null && err.code === 11000;
}

export async function closeDb() {
  if (client) {
    await client.close();
  }
  client = null;
  dbInstance = null;
  connectPromise = null;
}
