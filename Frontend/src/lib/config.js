export const API_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://localhost:4000";

export const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:4000/ws";

export const DEFAULT_MATCH_ID = "demo";
export const AUTH_TOKEN_STORAGE_KEY = "krikbuzz_auth_token";
