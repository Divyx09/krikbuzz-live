import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { createApp } from "../src/app.js";
import { signAuthToken } from "../src/lib/auth.js";
import { computeScorecard, formatOvers } from "../src/lib/scorecard.js";
import { createSimulatedBall } from "../src/services/matchEngine.js";

function makeBall(overrides) {
  return {
    seq: 1,
    epoch: 1,
    match_id: "demo",
    innings: 1,
    over_no: 0,
    ball_in_over: 1,
    is_legal: true,
    runs_off_bat: 0,
    extras: 0,
    extra_type: null,
    is_wicket: false,
    wicket_type: null,
    batter: "R. Sharma",
    bowler: "D. Chahar",
    shot_zone: "cover",
    ...overrides,
  };
}

describe("Phase 2 deterministic scorecard", () => {
  it("formats legal balls into cricket overs accurately", () => {
    assert.equal(formatOvers(0), "0.0");
    assert.equal(formatOvers(5), "0.5");
    assert.equal(formatOvers(6), "1.0");
    assert.equal(formatOvers(11), "1.5");
    assert.equal(formatOvers(120), "20.0");
  });

  it("excludes wides and no-balls from overs and separates batter/bowler stats", () => {
    const balls = [
      makeBall({ seq: 1, ball_in_over: 1, runs_off_bat: 4 }),
      makeBall({ seq: 2, ball_in_over: null, is_legal: false, extras: 1, extra_type: "WD" }),
      makeBall({ seq: 3, ball_in_over: 2, runs_off_bat: 6 }),
      makeBall({ seq: 4, ball_in_over: null, is_legal: false, runs_off_bat: 4, extras: 1, extra_type: "NB" }),
      makeBall({ seq: 5, ball_in_over: 3, extras: 1, extra_type: "B" }),
      makeBall({ seq: 6, ball_in_over: 4, extras: 1, extra_type: "LB" }),
      makeBall({ seq: 7, ball_in_over: 5, is_wicket: true, wicket_type: "run out" }),
    ];

    const sc = computeScorecard(balls, {
      match_epoch: 1,
      current_innings: 1,
      max_overs: 20,
      last_seq: 7,
    });

    // 5 legal balls only (WD + NB excluded from overs)
    assert.equal(sc.overs, "0.5");
    assert.equal(sc.legalBalls, 5);
    // 4 + 1(WD) + 6 + 5(NB+4) + 1(B) + 1(LB) + 0 = 18
    assert.equal(sc.totalRuns, 18);
    assert.equal(sc.wickets, 1);
    assert.deepEqual(sc.extras, { wd: 1, nb: 1, b: 1, lb: 1, total: 4 });
    // CRR = (18 / 5) * 6 = 21.6
    assert.equal(sc.runRate, 21.6);

    // Batter faced 6 balls (WD excluded, NB included), scored 14 off bat
    assert.equal(sc.topBatter.runs, 14);
    assert.equal(sc.topBatter.balls, 6);
    assert.equal(sc.topBatter.fours, 2);
    assert.equal(sc.topBatter.sixes, 1);

    // Bowler conceded 16 (byes + leg-byes excluded) and 0 wickets (run out excluded)
    assert.equal(sc.topBowler.runs, 16);
    assert.equal(sc.topBowler.wickets, 0);
    assert.equal(sc.topBowler.overs, "0.5");
  });

  it("ignores balls from previous match epochs and detects chase completion", () => {
    const balls = [
      makeBall({ seq: 1, epoch: 1, innings: 1, runs_off_bat: 6 }),
      makeBall({ seq: 2, epoch: 2, innings: 1, runs_off_bat: 4 }),
      makeBall({ seq: 3, epoch: 2, innings: 2, runs_off_bat: 6 }),
    ];

    const sc = computeScorecard(balls, {
      match_epoch: 2,
      current_innings: 2,
      max_overs: 20,
      target_runs: 5,
      team_a: "Mumbai Strikers",
      team_b: "Chennai Kings",
      batting_team: "Chennai Kings",
      bowling_team: "Mumbai Strikers",
      last_seq: 3,
    });

    assert.equal(sc.innings[1].totalRuns, 4);
    assert.equal(sc.totalRuns, 6);
    assert.equal(sc.overs, "0.1");
    assert.match(sc.result, /won by 10 wicket/i);
  });

  it("generates valid simulated T20 deliveries", () => {
    const match = {
      _id: "demo",
      match_epoch: 1,
      current_innings: 1,
      team_a: "Mumbai Strikers",
      team_b: "Chennai Kings",
      batting_team: "Mumbai Strikers",
      bowling_team: "Chennai Kings",
    };

    for (let i = 1; i <= 30; i += 1) {
      const ball = createSimulatedBall({ match, inningsBalls: [], seq: i });
      assert.equal(ball.seq, i);
      assert.equal(ball.over_no, 0);
      assert.ok(ball.runs_off_bat >= 0);
      assert.ok(ball.extras >= 0);
      assert.ok(ball.description.length > 0);
      if (ball.is_legal) {
        assert.equal(ball.ball_in_over, 1);
      } else {
        assert.equal(ball.ball_in_over, null);
      }
    }
  });
});

describe("Phase 2 matches API validation & RBAC", () => {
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

  it("rejects unauthenticated simulate requests with 401", async () => {
    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ count: 1 }),
    });
    assert.equal(res.status, 401);
  });

  it("blocks fan role from simulate endpoint with 403", async () => {
    const token = signAuthToken({
      id: "fan-id-1",
      email: "fan@krikbuzz.live",
      name: "Fan",
      role: "fan",
    });

    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ count: 1 }),
    });
    assert.equal(res.status, 403);
  });

  it("rejects invalid count on simulate for admin with 400", async () => {
    const token = signAuthToken({
      id: "admin-id-1",
      email: "admin@krikbuzz.live",
      name: "Admin",
      role: "admin",
    });

    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ count: 999 }),
    });
    assert.equal(res.status, 400);
  });

  it("rejects non-numeric since query on /balls with 400", async () => {
    const res = await fetch(`${baseUrl}/api/matches/demo/balls?since=abc`);
    assert.equal(res.status, 400);
  });
});
