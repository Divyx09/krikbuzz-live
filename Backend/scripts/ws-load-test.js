import assert from "node:assert/strict";
import WebSocket from "ws";

const BASE_URL = (process.env.TEST_BASE_URL || "http://127.0.0.1:4000").replace(
  /\/$/,
  ""
);
const WS_URL =
  process.env.TEST_WS_URL ||
  BASE_URL.replace(/^http/, "ws").replace(/\/$/, "") + "/ws";
const MATCH_ID = process.env.TEST_MATCH_ID || "demo";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@krikbuzz.live";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMeAdmin123!";
const CLIENT_COUNT = Number.parseInt(process.env.WS_LOAD_CLIENTS || "50", 10);

async function loginAdmin() {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  if (!res.ok) {
    throw new Error(`Admin login failed (${res.status}): ${await res.text()}`);
  }
  const data = await res.json();
  return data.token;
}

async function simulate(token, count = 1) {
  const res = await fetch(`${BASE_URL}/api/matches/${MATCH_ID}/simulate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ count }),
  });
  if (!res.ok) {
    throw new Error(`Simulate failed (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

function connectClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const received = [];
    let connectedMsg = null;

    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`Timeout waiting for WS connection: ${url}`));
    }, 5_000);

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "connected") {
        connectedMsg = msg;
        clearTimeout(timer);
        resolve({ ws, received, connectedMsg });
        return;
      }
      received.push({ msg, at: Date.now() });
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForSeq(client, targetSeq, timeoutMs = 3_000) {
  const existing = client.received.find(
    (entry) => entry.msg.type === "ball" && entry.msg.seq === targetSeq
  );
  if (existing) return Promise.resolve(existing.at);

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Client missed seq ${targetSeq} within ${timeoutMs}ms`));
    }, timeoutMs);

    const onMessage = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "ball" && msg.seq === targetSeq) {
        clearTimeout(timer);
        client.ws.off("message", onMessage);
        resolve(Date.now());
      }
    };
    client.ws.on("message", onMessage);
  });
}

async function main() {
  console.log(`[ws-load] Target: ${WS_URL}?matchId=${MATCH_ID}`);
  const token = await loginAdmin();

  // 1. Open 50 concurrent WS clients.
  const clients = await Promise.all(
    Array.from({ length: CLIENT_COUNT }, () =>
      connectClient(`${WS_URL}?matchId=${MATCH_ID}`)
    )
  );
  console.log(`[ws-load] Connected ${clients.length}/${CLIENT_COUNT} clients.`);

  // 2. Trigger 1 ball and measure fan-out latency across ALL 50 clients.
  const triggerAt = Date.now();
  const sim1 = await simulate(token, 1);
  const targetSeq = sim1.generated[0].seq;

  const arrivalTimes = await Promise.all(
    clients.map((client) => waitForSeq(client, targetSeq))
  );
  const latencies = arrivalTimes.map((t) => Math.max(0, t - triggerAt));
  const maxLatency = Math.max(...latencies);
  const avgLatency =
    latencies.reduce((sum, v) => sum + v, 0) / latencies.length;

  console.log(
    `[ws-load] Fan-out seq #${targetSeq}: ${clients.length}/${CLIENT_COUNT} delivered | avg=${avgLatency.toFixed(1)}ms | max=${maxLatency}ms`
  );
  assert.ok(maxLatency < 1_000, `Expected max latency < 1000ms, got ${maxLatency}ms`);

  // 3. Disconnect 1 client, generate 3 balls offline, reconnect with ?since= and verify ZERO gaps & ZERO duplicates.
  const droppedLastSeq = targetSeq;
  const victim = clients.pop();
  victim.ws.close();
  await new Promise((resolve) => victim.ws.once("close", resolve));

  const sim3 = await simulate(token, 3);
  const expectedSeqs = sim3.generated.map((b) => b.seq);

  const reconnected = await connectClient(
    `${WS_URL}?matchId=${MATCH_ID}&since=${droppedLastSeq}`
  );
  await waitForSeq(reconnected, expectedSeqs[expectedSeqs.length - 1], 4_000);

  const replayedSeqs = reconnected.received
    .filter((e) => e.msg.type === "ball" && e.msg.seq <= expectedSeqs[expectedSeqs.length - 1])
    .map((e) => e.msg.seq);

  // Check exact sequence up to expectedSeqs[last] (allowing any concurrent auto-sim ball that fell between simulate calls).
  const expectedContinuous = Array.from(
    { length: expectedSeqs[expectedSeqs.length - 1] - droppedLastSeq },
    (_, i) => droppedLastSeq + 1 + i
  );

  assert.deepEqual(
    replayedSeqs,
    expectedContinuous,
    `Replay mismatch: got ${JSON.stringify(replayedSeqs)}, expected ${JSON.stringify(expectedContinuous)}`
  );

  console.log(
    `[ws-load] Reconnect replay passed (since=${droppedLastSeq}): ${replayedSeqs.length} ball(s) in exact order ${JSON.stringify(replayedSeqs)}, zero gaps, zero duplicates.`
  );

  reconnected.ws.close();
  for (const c of clients) c.ws.close();
  console.log("[ws-load] ALL CHECKS PASSED.");
}

main().catch((err) => {
  console.error("[ws-load] FAILED:", err);
  process.exit(1);
});
