import { API_URL } from "./config";

export class ApiError extends Error {
  constructor(status, message, code, data = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function apiRequest(path, options = {}) {
  const { token, headers, ...rest } = options;

  const res = await fetch(`${API_URL}${path}`, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error || `Request failed (${res.status})`,
      data?.code,
      data
    );
  }

  return data;
}

export async function checkHealth() {
  return apiRequest("/api/health", { cache: "no-store" });
}

export async function signupUser(payload) {
  return apiRequest("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function loginUser(payload) {
  return apiRequest("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchCurrentUser(token) {
  return apiRequest("/api/auth/me", {
    method: "GET",
    token,
    cache: "no-store",
  });
}

export async function fetchMatches() {
  return apiRequest("/api/matches", { cache: "no-store" });
}

export async function fetchExternalMatches() {
  return apiRequest("/api/matches/external", { cache: "no-store" });
}

export async function fetchMatchDetail(matchId) {
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}`, {
    cache: "no-store",
  });
}

export async function fetchBallsSince(matchId, since = 0) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
    { cache: "no-store" }
  );
}

export async function simulateBalls(matchId, count, token) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/simulate`,
    {
      method: "POST",
      token,
      body: JSON.stringify({ count }),
    }
  );
}

export async function fetchLeaderboard(matchId) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    { cache: "no-store" }
  );
}

export async function fetchMyPredictions(matchId, token) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
    {
      method: "GET",
      token,
      cache: "no-store",
    }
  );
}

export async function submitPrediction(matchId, payload, token) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: "POST",
      token,
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchChatHistory(matchId, limit = 50) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`,
    { cache: "no-store" }
  );
}

export async function sendChatMessage(matchId, text, token) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    {
      method: "POST",
      token,
      body: JSON.stringify({ text }),
    }
  );
}

export async function askMatch(matchId, question, token = null) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: "POST",
      token,
      body: JSON.stringify({ question }),
    }
  );
}

export async function fetchMatchSummary(matchId) {
  return apiRequest(
    `/api/matches/${encodeURIComponent(matchId)}/summary`,
    { cache: "no-store" }
  );
}
