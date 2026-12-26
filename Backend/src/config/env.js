import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

// Support both Backend/.env and repository root .env without overriding shell env.
dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), "..", ".env") });

const booleanFlag = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((val) => (val === undefined ? undefined : val === "true" || val === "1"));

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/krikbuzz"),
  MONGODB_DB_NAME: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).default("redis://127.0.0.1:6379"),
  REDIS_ENABLED: z.enum(["auto", "true", "false"]).default("auto"),
  JWT_SECRET: z
    .string()
    .min(16, "JWT_SECRET must be at least 16 characters")
    .default("dev-only-insecure-secret-change-in-production"),
  JWT_EXPIRES_IN: z.string().min(1).default("7d"),
  ADMIN_EMAIL: z.string().email().default("admin@krikbuzz.live"),
  ADMIN_PASSWORD: z.string().min(8).default("ChangeMeAdmin123!"),
  ADMIN_NAME: z.string().min(1).max(80).default("Match Admin"),
  SIMULATOR_ENABLED: booleanFlag.transform((val) => val ?? true),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(500).max(60_000).default(3_000),
  CRICKET_API_URL: z.string().default("https://api.cricapi.com/v1"),
  CRICKET_API_KEY: z.string().optional().default(""),
  EXTERNAL_FEED_POLL_MS: z.coerce.number().int().min(15_000).max(600_000).default(60_000),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().default("gemini-3.5-flash-lite"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
    .join("\n");
  throw new Error(`Invalid environment configuration:\n${details}`);
}

if (
  parsed.data.NODE_ENV === "production" &&
  parsed.data.JWT_SECRET === "dev-only-insecure-secret-change-in-production"
) {
  throw new Error("JWT_SECRET must be explicitly set in production");
}

export const env = parsed.data;

export const corsOrigins = env.CORS_ORIGIN.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
