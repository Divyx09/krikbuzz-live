import { env } from "../config/env.js";

const BLOCKED_PATTERNS = [
  /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|dickhead\w*|motherfucker\w*|cunt\w*)\b/i,
  /\b(idiot\w*|moron\w*|stupid\s+loser|kill\s+yourself|kys)\b/i,
  /\b(die\s+you|hate\s+you|i\s+will\s+kill|go\s+to\s+hell)\b/i,
  /\b(retard\w*|scammer\w*|nigger\w*|faggot\w*)\b/i,
];

function isGeminiConfigured() {
  return Boolean(
    env.GEMINI_API_KEY &&
      env.GEMINI_API_KEY.trim() !== "" &&
      env.GEMINI_API_KEY.trim() !== "your-gemini-api-key"
  );
}

export function ruleBasedModeration(text) {
  const normalized = String(text || "").trim();
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(normalized)) {
      return { flagged: true, reason: "Abusive or harassing language detected", source: "rules" };
    }
  }
  return { flagged: false, reason: null, source: "rules" };
}

export async function moderateChatMessage(text) {
  const ruleCheck = ruleBasedModeration(text);
  if (ruleCheck.flagged) {
    return ruleCheck;
  }

  if (!isGeminiConfigured()) {
    return ruleCheck;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4_000);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `You are a sports chat moderator. Respond with ONLY valid JSON {"flagged": boolean, "reason": string | null}. Flag only abuse, harassment, slurs, threats, or severe profanity. Allow normal cricket banter, rivalry, and excitement.\n\nMESSAGE:\n"""${String(text).slice(0, 300)}"""`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!response.ok) {
      return ruleCheck;
    }

    const payload = await response.json();
    const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = JSON.parse(rawText);

    return {
      flagged: Boolean(parsed?.flagged),
      reason: parsed?.reason ? String(parsed.reason) : null,
      source: "gemini",
    };
  } catch {
    // Fail back to deterministic rules if Gemini times out or is unavailable.
    return ruleCheck;
  } finally {
    clearTimeout(timeout);
  }
}
