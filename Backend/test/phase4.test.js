import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { createApp } from "../src/app.js";
import { signAuthToken } from "../src/lib/auth.js";
import {
  bucketForRuns,
  getNextOpenOver,
  isOverLocked,
  scorePrediction,
} from "../src/lib/predictions.js";
import { createMemoryRateLimiter } from "../src/realtime/rateLimiter.js";
import { ruleBasedModeration } from "../src/services/moderation.js";

describe("Phase 4 prediction scoring & locking", () => {
  it("maps over run totals to exact buckets", () => {
    assert.equal(bucketForRuns(0), "0-5");
    assert.equal(bucketForRuns(5), "0-5");
    assert.equal(bucketForRuns(6), "6-10");
    assert.equal(bucketForRuns(10), "6-10");
    assert.equal(bucketForRuns(11), "11+");
    assert.equal(bucketForRuns(24), "11+");
  });

  it("scores 10 exact, 3 adjacent, and 0 opposite bucket", () => {
    assert.equal(scorePrediction("0-5", 4), 10);
    assert.equal(scorePrediction("0-5", 7), 3);
    assert.equal(scorePrediction("0-5", 14), 0);

    assert.equal(scorePrediction("6-10", 8), 10);
    assert.equal(scorePrediction("6-10", 3), 3);
    assert.equal(scorePrediction("6-10", 12), 3);

    assert.equal(scorePrediction("11+", 15), 10);
    assert.equal(scorePrediction("11+", 9), 3);
    assert.equal(scorePrediction("11+", 2), 0);
  });

  it("locks overs once they begin or pass", () => {
    // Before first ball of innings 1, over 0 is open.
    assert.equal(
      isOverLocked({ currentInnings: 1, inningsBalls: [], innings: 1, overNo: 0 }),
      false
    );
    assert.equal(
      getNextOpenOver({ currentInnings: 1, inningsBalls: [], maxOvers: 20 }),
      0
    );

    // Once a ball (even a wide) is bowled in over 0, over 0 locks and over 1 opens.
    const balls = [{ over_no: 0, is_legal: false }];
    assert.equal(
      isOverLocked({ currentInnings: 1, inningsBalls: balls, innings: 1, overNo: 0 }),
      true
    );
    assert.equal(
      isOverLocked({ currentInnings: 1, inningsBalls: balls, innings: 1, overNo: 1 }),
      false
    );
    assert.equal(
      getNextOpenOver({ currentInnings: 1, inningsBalls: balls, maxOvers: 20 }),
      1
    );

    // In innings 2, all innings 1 overs are locked.
    assert.equal(
      isOverLocked({ currentInnings: 2, inningsBalls: [], innings: 1, overNo: 19 }),
      true
    );
  });
});

describe("Phase 4 chat rate limit & moderation", () => {
  it("allows 5 messages within 10s, blocks 6th, and recovers after window", () => {
    let clock = 1_000;
    const limiter = createMemoryRateLimiter({
      limit: 5,
      windowMs: 10_000,
      now: () => clock,
    });

    for (let i = 0; i < 5; i += 1) {
      assert.equal(limiter.check("demo:user1").allowed, true);
      clock += 500;
    }

    const blocked = limiter.check("demo:user1");
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);

    // Different user has independent quota.
    assert.equal(limiter.check("demo:user2").allowed, true);

    // Advance past the 10s window from the first message.
    clock += 8_000;
    assert.equal(limiter.check("demo:user1").allowed, true);
  });

  it("blocks abusive chat messages and allows normal cricket banter", () => {
    assert.equal(ruleBasedModeration("What a cover drive by Sharma!").flagged, false);
    assert.equal(ruleBasedModeration("Come on Chennai, need a wicket!").flagged, false);
    assert.equal(ruleBasedModeration("You are an idiot").flagged, true);
    assert.equal(ruleBasedModeration("that was fucking terrible").flagged, true);
  });
});

describe("Phase 4 API auth & validation", () => {
  let server;
  let baseUrl;

  before(async () => {
    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it("requires Bearer auth on predictions and chat POST endpoints", async () => {
    const predRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ innings: 1, over: 5, bucket: "6-10" }),
    });
    assert.equal(predRes.status, 401);

    const chatRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello!" }),
    });
    assert.equal(chatRes.status, 401);
  });

  it("rejects invalid bucket and blank chat text with 400", async () => {
    const token = signAuthToken({
      id: "507f1f77bcf86cd799439011",
      email: "fan@krikbuzz.live",
      name: "Fan",
      role: "fan",
    });

    const predRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ innings: 1, over: 5, bucket: "100+" }),
    });
    assert.equal(predRes.status, 400);

    const chatRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ text: "   " }),
    });
    assert.equal(chatRes.status, 400);
  });
});
