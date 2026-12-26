import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import WebSocket from "ws";
import { closePubSub, initPubSub } from "../src/realtime/pubsub.js";
import {
  attachWebSocketHub,
  createReplayController,
  publishMatchEvent,
} from "../src/realtime/wsHub.js";

describe("Phase 3 replay buffer state machine", () => {
  it("deduplicates overlapping live ball events without dropping commentary patches", () => {
    const sent = [];
    const ctrl = createReplayController({
      initialSeq: 42,
      send: (ev) => sent.push(ev),
    });

    // Live events arrive mid-replay: ball #45 overlaps DB, ball #46 is new, commentary #44 shares a replayed seq.
    ctrl.onLiveEvent({ type: "ball", seq: 45 });
    ctrl.onLiveEvent({ type: "commentary", seq: 44, text: "Cracking drive!" });
    ctrl.onLiveEvent({ type: "ball", seq: 46 });

    // DB replay returns 43, 44, 45.
    ctrl.sendReplayedBall({ type: "ball", seq: 43 });
    ctrl.sendReplayedBall({ type: "ball", seq: 44 });
    ctrl.sendReplayedBall({ type: "ball", seq: 45 });

    const finalSeq = ctrl.finishReplay();
    assert.equal(finalSeq, 46);

    assert.deepEqual(sent, [
      { type: "ball", seq: 43 },
      { type: "ball", seq: 44 },
      { type: "ball", seq: 45 },
      { type: "commentary", seq: 44, text: "Cracking drive!" },
      { type: "ball", seq: 46 },
    ]);

    // Subsequent duplicate ball #46 is ignored; #47 goes straight through.
    ctrl.onLiveEvent({ type: "ball", seq: 46 });
    ctrl.onLiveEvent({ type: "ball", seq: 47 });
    assert.deepEqual(
      sent.filter((e) => e.type === "ball").map((e) => e.seq),
      [43, 44, 45, 46, 47]
    );
  });
});

describe("Phase 3 WebSocket hub integration", () => {
  let server;
  let hub;
  let wsUrl;

  const mockBalls = [
    { seq: 1, epoch: 1, matchId: "demo", code: "4", runsTotal: 4 },
    { seq: 2, epoch: 1, matchId: "demo", code: "1", runsTotal: 1 },
    { seq: 3, epoch: 1, matchId: "demo", code: "6", runsTotal: 6 },
  ];

  before(async () => {
    await initPubSub("memory");
    server = http.createServer();
    hub = attachWebSocketHub(server, {
      hookSimulator: false,
      loadMatch: async (id) =>
        id === "demo" ? { _id: "demo", last_seq: 3, match_epoch: 1 } : null,
      loadBallsSince: async (_id, since) => mockBalls.filter((b) => b.seq > since),
    });
    await new Promise((resolve) => server.listen(0, resolve));
    const addr = server.address();
    wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
  });

  after(async () => {
    await hub.close();
    await new Promise((resolve) => server.close(resolve));
    await closePubSub();
  });

  it("closes unknown matchId with 4404", async () => {
    const ws = new WebSocket(`${wsUrl}?matchId=missing`);
    const closeCode = await new Promise((resolve) => {
      ws.on("close", (code) => resolve(code));
    });
    assert.equal(closeCode, 4404);
  });

  it("closes invalid since query with 4400", async () => {
    const ws = new WebSocket(`${wsUrl}?matchId=demo&since=-2`);
    const closeCode = await new Promise((resolve) => {
      ws.on("close", (code) => resolve(code));
    });
    assert.equal(closeCode, 4400);
  });

  it("replays missed balls in order and streams live broadcasts + commentary patches", async () => {
    const ws = new WebSocket(`${wsUrl}?matchId=demo&since=1`);
    const messages = [];

    await new Promise((resolve) => {
      const onReplay = (raw) => {
        const msg = JSON.parse(raw.toString());
        messages.push(msg);
        if (msg.type === "replay_end") {
          ws.off("message", onReplay);
          resolve();
        }
      };
      ws.on("message", onReplay);
    });

    assert.deepEqual(
      messages.filter((m) => m.type === "ball").map((m) => m.seq),
      [2, 3]
    );

    const liveDone = new Promise((resolve) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        messages.push(msg);
        if (msg.type === "commentary") resolve();
      });
    });

    await publishMatchEvent("demo", {
      type: "ball",
      seq: 4,
      epoch: 1,
      data: { seq: 4, code: "W" },
    });
    await publishMatchEvent("demo", {
      type: "commentary",
      seq: 4,
      text: "Timber! Middle stump uprooted.",
    });

    await liveDone;
    ws.close();

    assert.deepEqual(
      messages.filter((m) => m.type === "ball").map((m) => m.seq),
      [2, 3, 4]
    );
    assert.equal(
      messages.find((m) => m.type === "commentary")?.text,
      "Timber! Middle stump uprooted."
    );
  });
});
