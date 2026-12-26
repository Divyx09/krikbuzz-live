import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { createApp } from "../src/app.js";
import { normalizeExternalMatch } from "../src/services/externalFeed.js";

describe("External live cricket API adapter", () => {
  it("normalizes CricketData payloads cleanly", () => {
    const normalized = normalizeExternalMatch({
      id: "ext-123",
      name: "India vs Australia, 1st T20I",
      matchType: "t20",
      status: "India need 14 runs in 9 balls",
      venue: "Wankhede Stadium",
      date: "2026-12-26",
      teams: ["India", "Australia"],
      matchStarted: true,
      matchEnded: false,
      score: [
        { inning: "Australia Inning 1", r: 184, w: 6, o: 20 },
        { inning: "India Inning 1", r: 171, w: 4, o: 18.3 },
      ],
    });

    assert.equal(normalized.id, "ext-123");
    assert.equal(normalized.matchType, "T20");
    assert.equal(normalized.scores.length, 2);
    assert.equal(normalized.scores[1].runs, 171);
    assert.equal(normalized.scores[1].overs, 18.3);
  });

  it("returns graceful unconfigured payload on GET /api/matches/external", async () => {
    const app = createApp();
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const addr = server.address();
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/matches/external`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.provider, "cricketdata");
      assert.equal(typeof body.configured, "boolean");
      assert.ok(Array.isArray(body.matches));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
