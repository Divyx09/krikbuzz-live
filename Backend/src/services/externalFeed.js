import { env } from "../config/env.js";

let cachedMatches = [];
let lastFetchedAt = 0;
let pollTimer = null;
let lastError = null;

export function isExternalFeedConfigured() {
  return Boolean(
    env.CRICKET_API_KEY &&
      env.CRICKET_API_KEY.trim() !== "" &&
      env.CRICKET_API_KEY.trim() !== "your-cricket-api-key"
  );
}

export function normalizeExternalMatch(raw) {
  const scores = Array.isArray(raw.score)
    ? raw.score.map((s) => ({
        inning: s.inning || "Innings",
        runs: Number(s.r ?? 0),
        wickets: Number(s.w ?? 0),
        overs: Number(s.o ?? 0),
      }))
    : [];

  return {
    id: String(raw.id || raw.name || "unknown"),
    name: String(raw.name || "Cricket Match"),
    matchType: String(raw.matchType || "match").toUpperCase(),
    status: String(raw.status || ""),
    venue: String(raw.venue || ""),
    date: String(raw.date || ""),
    teams: Array.isArray(raw.teams) ? raw.teams.map(String) : [],
    matchStarted: Boolean(raw.matchStarted),
    matchEnded: Boolean(raw.matchEnded),
    scores,
  };
}

export async function fetchExternalLiveMatches({ force = false } = {}) {
  if (!isExternalFeedConfigured()) {
    return {
      provider: "cricketdata",
      configured: false,
      matches: [],
      updatedAt: null,
      error: null,
    };
  }

  const now = Date.now();
  const ttlMs = Math.max(15_000, env.EXTERNAL_FEED_POLL_MS);
  if (!force && lastFetchedAt > 0 && now - lastFetchedAt < ttlMs) {
    return {
      provider: "cricketdata",
      configured: true,
      matches: cachedMatches,
      updatedAt: new Date(lastFetchedAt).toISOString(),
      error: lastError,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6_000);

  try {
    const base = env.CRICKET_API_URL.replace(/\/$/, "");
    const url = `${base}/currentMatches?apikey=${encodeURIComponent(env.CRICKET_API_KEY)}&offset=0`;
    const res = await fetch(url, { signal: controller.signal });

    if (!res.ok) {
      throw new Error(`External API returned HTTP ${res.status}`);
    }

    const payload = await res.json();
    if (payload?.status !== "success" || !Array.isArray(payload?.data)) {
      throw new Error(payload?.reason || "Unexpected response from external cricket API");
    }

    cachedMatches = payload.data
      .map(normalizeExternalMatch)
      .slice(0, 12);
    lastFetchedAt = Date.now();
    lastError = null;
  } catch (err) {
    lastError = err.message || "Failed to fetch external cricket matches";
  } finally {
    clearTimeout(timeout);
  }

  return {
    provider: "cricketdata",
    configured: true,
    matches: cachedMatches,
    updatedAt: lastFetchedAt > 0 ? new Date(lastFetchedAt).toISOString() : null,
    error: lastError,
  };
}

export function startExternalFeedPoller() {
  if (pollTimer || !isExternalFeedConfigured()) return;

  void fetchExternalLiveMatches({ force: true });
  pollTimer = setInterval(() => {
    void fetchExternalLiveMatches({ force: true });
  }, Math.max(30_000, env.EXTERNAL_FEED_POLL_MS));
  pollTimer.unref();
  console.log(
    `[externalFeed] CricketData poller running every ${Math.max(30_000, env.EXTERNAL_FEED_POLL_MS)}ms`
  );
}

export function stopExternalFeedPoller() {
  if (!pollTimer) return;
  clearInterval(pollTimer);
  pollTimer = null;
}
