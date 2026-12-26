import { getCollections } from "../db/mongo.js";
import { AppError } from "../lib/errors.js";
import { computeScorecard, formatBallCode } from "../lib/scorecard.js";

const ROSTERS = {
  "Mumbai Strikers": {
    batters: [
      "R. Sharma",
      "I. Kishan",
      "S. Yadav",
      "T. Varma",
      "H. Pandya",
      "T. David",
      "N. Dhir",
      "P. Chawla",
      "G. Coetzee",
      "J. Bumrah",
      "A. Madhwal",
    ],
    bowlers: [
      "J. Bumrah",
      "G. Coetzee",
      "H. Pandya",
      "P. Chawla",
      "A. Madhwal",
    ],
  },
  "Chennai Kings": {
    batters: [
      "R. Gaikwad",
      "R. Ravindra",
      "A. Rahane",
      "S. Dube",
      "D. Mitchell",
      "R. Jadeja",
      "M. Dhoni",
      "S. Thakur",
      "D. Chahar",
      "M. Pathirana",
      "M. Theekshana",
    ],
    bowlers: [
      "D. Chahar",
      "M. Pathirana",
      "R. Jadeja",
      "S. Thakur",
      "M. Theekshana",
    ],
  },
};

const FALLBACK_BATTERS = [
  "A. Verma",
  "K. Patel",
  "R. Iyer",
  "V. Nair",
  "S. Khan",
  "M. Rao",
  "D. Joshi",
  "P. Menon",
  "T. Bose",
  "N. Das",
  "H. Gill",
];

const FALLBACK_BOWLERS = ["M. Siraj", "A. Singh", "K. Yadav", "R. Ashwin", "B. Kumar"];

const OUTCOME_WEIGHTS = [
  { key: "dot", weight: 28 },
  { key: "single", weight: 26 },
  { key: "double", weight: 10 },
  { key: "four", weight: 13 },
  { key: "six", weight: 8 },
  { key: "wide", weight: 5 },
  { key: "noball", weight: 2 },
  { key: "legbye", weight: 2 },
  { key: "bye", weight: 1 },
  { key: "wicket", weight: 5 },
];

const TOTAL_WEIGHT = OUTCOME_WEIGHTS.reduce((sum, item) => sum + item.weight, 0);

const WICKET_TYPES = ["caught", "bowled", "lbw", "run out"];
const SHOT_ZONES = {
  dot: ["point", "cover", "square-leg"],
  single: ["long-off", "long-on", "square-leg"],
  double: ["square-leg", "mid-wicket", "third-man"],
  four: ["cover", "third-man", "mid-wicket"],
  six: ["long-on", "mid-wicket", "long-off"],
  wicket: ["fine-leg", "point", "mid-wicket"],
  wide: ["third-man"],
  noball: ["long-off", "cover"],
  bye: ["third-man"],
  legbye: ["fine-leg"],
};

const ballListeners = new Set();
const matchLocks = new Map();
let simulatorTimer = null;
let simulatorBusy = false;

export function onBallCommitted(listener) {
  ballListeners.add(listener);
  return () => ballListeners.delete(listener);
}

async function emitBallCommitted(serializedBall, matchDoc, scorecard) {
  for (const listener of ballListeners) {
    try {
      await listener(serializedBall, matchDoc, scorecard);
    } catch (err) {
      console.error("[matchEngine] ball listener error:", err);
    }
  }
}

function pickRandom(items, rng = Math.random) {
  return items[Math.floor(rng() * items.length)];
}

function pickOutcome(rng = Math.random) {
  let cursor = rng() * TOTAL_WEIGHT;
  for (const item of OUTCOME_WEIGHTS) {
    cursor -= item.weight;
    if (cursor <= 0) return item.key;
  }
  return "dot";
}

function getTeamLineup(teamName) {
  return (
    ROSTERS[teamName] ?? {
      batters: FALLBACK_BATTERS,
      bowlers: FALLBACK_BOWLERS,
    }
  );
}

function buildDescription(ball) {
  if (ball.is_wicket) {
    return `${ball.bowler} strikes! ${ball.batter} dismissed (${ball.wicket_type}).`;
  }
  if (ball.extra_type === "WD") {
    return `Wide down leg from ${ball.bowler}; ${ball.extras} extra run(s).`;
  }
  if (ball.extra_type === "NB") {
    return `No-ball by ${ball.bowler}! ${ball.runs_off_bat > 0 ? `${ball.batter} takes ${ball.runs_off_bat} off the bat.` : "Free hit coming up."}`;
  }
  if (ball.extra_type === "B") {
    return `Sneaked past the keeper — ${ball.extras} bye(s) taken.`;
  }
  if (ball.extra_type === "LB") {
    return `Off the pad into space — ${ball.extras} leg bye(s).`;
  }
  if (ball.runs_off_bat === 6) {
    return `HUGE! ${ball.batter} launches ${ball.bowler} over ${ball.shot_zone.replace("-", " ")} for SIX.`;
  }
  if (ball.runs_off_bat === 4) {
    return `FOUR! ${ball.batter} strokes ${ball.bowler} past ${ball.shot_zone.replace("-", " ")}.`;
  }
  if (ball.runs_off_bat === 0) {
    return `Dot ball. ${ball.bowler} hits a tight line to ${ball.batter}.`;
  }
  return `${ball.batter} works ${ball.bowler} toward ${ball.shot_zone.replace("-", " ")} for ${ball.runs_off_bat}.`;
}

export function createSimulatedBall({ match, inningsBalls, seq, rng = Math.random }) {
  const battingTeam = match.batting_team || match.team_a;
  const bowlingTeam = match.bowling_team || match.team_b;
  const battingLineup = getTeamLineup(battingTeam).batters;
  const bowlingLineup = getTeamLineup(bowlingTeam).bowlers;

  const legalBallsSoFar = inningsBalls.filter((b) => b.is_legal).length;
  const wicketsSoFar = inningsBalls.filter((b) => b.is_wicket).length;
  const overNo = Math.floor(legalBallsSoFar / 6);
  const nextLegalInOver = (legalBallsSoFar % 6) + 1;

  // Rotate batting pair simply based on wickets + strike flips.
  const strikerIdx = Math.min(wicketsSoFar, battingLineup.length - 1);
  const nonStrikerIdx = Math.min(wicketsSoFar + 1, battingLineup.length - 1);
  const oddRunParity =
    inningsBalls.reduce((sum, b) => sum + (b.runs_off_bat || 0), 0) % 2;
  const batter =
    (overNo + oddRunParity) % 2 === 0
      ? battingLineup[strikerIdx]
      : battingLineup[nonStrikerIdx];
  const bowler = bowlingLineup[overNo % bowlingLineup.length];

  const outcome = pickOutcome(rng);
  let isLegal = true;
  let runsOffBat = 0;
  let extras = 0;
  let extraType = null;
  let isWicket = false;
  let wicketType = null;

  switch (outcome) {
    case "dot":
      break;
    case "single":
      runsOffBat = 1;
      break;
    case "double":
      runsOffBat = 2;
      break;
    case "four":
      runsOffBat = 4;
      break;
    case "six":
      runsOffBat = 6;
      break;
    case "wide":
      isLegal = false;
      extras = 1;
      extraType = "WD";
      break;
    case "noball":
      isLegal = false;
      extras = 1;
      extraType = "NB";
      runsOffBat = rng() < 0.3 ? 4 : rng() < 0.5 ? 1 : 0;
      break;
    case "bye":
      extras = 1;
      extraType = "B";
      break;
    case "legbye":
      extras = 1;
      extraType = "LB";
      break;
    case "wicket":
      isWicket = true;
      wicketType = pickRandom(WICKET_TYPES, rng);
      break;
  }

  const shotZone = pickRandom(SHOT_ZONES[outcome] || ["point"], rng);

  const ball = {
    match_id: match._id,
    epoch: match.match_epoch ?? 1,
    seq,
    innings: match.current_innings ?? 1,
    over_no: overNo,
    ball_in_over: isLegal ? nextLegalInOver : null,
    is_legal: isLegal,
    runs_off_bat: runsOffBat,
    extras,
    extra_type: extraType,
    is_wicket: isWicket,
    wicket_type: wicketType,
    batter,
    bowler,
    shot_zone: shotZone,
    description: "",
    commentary: null,
    created_at: new Date(),
  };

  ball.description = buildDescription(ball);
  return ball;
}

export function serializeBall(doc) {
  return {
    seq: doc.seq,
    epoch: doc.epoch ?? 1,
    matchId: doc.match_id,
    innings: doc.innings,
    overNo: doc.over_no,
    ballInOver: doc.ball_in_over,
    isLegal: doc.is_legal,
    runsOffBat: doc.runs_off_bat,
    extras: doc.extras,
    extraType: doc.extra_type,
    runsTotal: (doc.runs_off_bat || 0) + (doc.extras || 0),
    isWicket: doc.is_wicket,
    wicketType: doc.wicket_type,
    batter: doc.batter,
    bowler: doc.bowler,
    shotZone: doc.shot_zone || "point",
    code: formatBallCode(doc),
    description: doc.description || buildDescription(doc),
    commentary: doc.commentary || null,
    createdAt:
      doc.created_at instanceof Date
        ? doc.created_at.toISOString()
        : String(doc.created_at),
  };
}

export function serializeMatch(doc, scorecard) {
  return {
    id: doc._id,
    title: doc.title,
    teamA: doc.team_a,
    teamB: doc.team_b,
    status: doc.status,
    currentInnings: doc.current_innings,
    maxOvers: doc.max_overs,
    lastSeq: doc.last_seq,
    epoch: doc.match_epoch ?? 1,
    battingTeam: doc.batting_team || doc.team_a,
    bowlingTeam: doc.bowling_team || doc.team_b,
    targetRuns: doc.target_runs ?? null,
    updatedAt:
      doc.updated_at instanceof Date
        ? doc.updated_at.toISOString()
        : String(doc.updated_at),
    scorecard,
  };
}

async function withMatchLock(matchId, task) {
  const prev = matchLocks.get(matchId) || Promise.resolve();
  let release;
  const next = new Promise((resolve) => {
    release = resolve;
  });
  matchLocks.set(matchId, prev.then(() => next));

  await prev;
  try {
    return await task();
  } finally {
    release();
    if (matchLocks.get(matchId) === next) {
      matchLocks.delete(matchId);
    }
  }
}

export async function generateNextBall(matchId) {
  return withMatchLock(matchId, async () => {
    const { matches, balls } = await getCollections();
    const match = await matches.findOne({ _id: matchId });
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const epoch = match.match_epoch ?? 1;
    const maxLegalBalls = (match.max_overs ?? 20) * 6;
    let activeMatch = match;

    let epochBalls = await balls
      .find({ match_id: matchId, epoch })
      .sort({ seq: 1 })
      .toArray();

    let inningsBalls = epochBalls.filter(
      (b) => b.innings === activeMatch.current_innings
    );
    const legalCount = inningsBalls.filter((b) => b.is_legal).length;
    const wicketCount = inningsBalls.filter((b) => b.is_wicket).length;
    const runsCount = inningsBalls.reduce(
      (sum, b) => sum + (b.runs_off_bat || 0) + (b.extras || 0),
      0
    );

    const inningsEnded = legalCount >= maxLegalBalls || wicketCount >= 10;
    const targetChased =
      activeMatch.current_innings === 2 &&
      activeMatch.target_runs !== null &&
      runsCount >= activeMatch.target_runs;

    // Transition cleanly to innings 2 or roll over to a new epoch while keeping seq strictly monotonic.
    if (activeMatch.current_innings === 1 && inningsEnded) {
      const targetRuns = runsCount + 1;
      const updated = await matches.findOneAndUpdate(
        { _id: matchId },
        {
          $set: {
            current_innings: 2,
            batting_team: activeMatch.team_b,
            bowling_team: activeMatch.team_a,
            target_runs: targetRuns,
            updated_at: new Date(),
          },
        },
        { returnDocument: "after" }
      );
      activeMatch = updated;
      inningsBalls = [];
    } else if (activeMatch.current_innings === 2 && (inningsEnded || targetChased)) {
      const updated = await matches.findOneAndUpdate(
        { _id: matchId },
        {
          $inc: { match_epoch: 1 },
          $set: {
            current_innings: 1,
            batting_team: activeMatch.team_a,
            bowling_team: activeMatch.team_b,
            target_runs: null,
            status: "live",
            updated_at: new Date(),
          },
        },
        { returnDocument: "after" }
      );
      activeMatch = updated;
      epochBalls = [];
      inningsBalls = [];
    }

    // Atomic single-document increment guarantees strictly monotonic seq per match.
    const seqDoc = await matches.findOneAndUpdate(
      { _id: matchId },
      {
        $inc: { last_seq: 1 },
        $set: { updated_at: new Date() },
      },
      { returnDocument: "after" }
    );

    const ballDoc = createSimulatedBall({
      match: seqDoc,
      inningsBalls,
      seq: seqDoc.last_seq,
    });

    await balls.insertOne(ballDoc);

    const updatedEpochBalls = [...epochBalls, ballDoc];
    const scorecard = computeScorecard(updatedEpochBalls, seqDoc);
    const serialized = serializeBall(ballDoc);

    await emitBallCommitted(serialized, seqDoc, scorecard);

    return {
      match: seqDoc,
      ball: serialized,
      scorecard,
    };
  });
}

export async function simulateMatchBalls(matchId, count = 1) {
  const generated = [];
  let latest = null;

  for (let i = 0; i < count; i += 1) {
    latest = await generateNextBall(matchId);
    generated.push(latest.ball);
  }

  return {
    matchId,
    generated,
    scorecard: latest.scorecard,
    lastSeq: latest.match.last_seq,
    epoch: latest.match.match_epoch ?? 1,
  };
}

export async function getMatchSnapshot(matchId) {
  const { matches, balls } = await getCollections();
  const match = await matches.findOne({ _id: matchId });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const epoch = match.match_epoch ?? 1;
  const epochBalls = await balls
    .find({ match_id: matchId, epoch })
    .sort({ seq: 1 })
    .toArray();

  const scorecard = computeScorecard(epochBalls, match);
  return {
    match: serializeMatch(match, scorecard),
    recentBalls: epochBalls.slice(-30).reverse().map(serializeBall),
  };
}

export function startDemoSimulator(intervalMs = 3_000) {
  if (simulatorTimer) return;

  simulatorTimer = setInterval(async () => {
    if (simulatorBusy) return;
    simulatorBusy = true;
    try {
      const { matches } = await getCollections();
      const demo = await matches.findOne({ _id: "demo" });
      if (!demo || demo.status !== "live") return;
      await generateNextBall("demo");
    } catch (err) {
      console.error("[simulator] tick failed:", err.message || err);
    } finally {
      simulatorBusy = false;
    }
  }, intervalMs);

  simulatorTimer.unref();
  console.log(`[simulator] Demo ball simulator running every ${intervalMs}ms`);
}

export function stopDemoSimulator() {
  if (!simulatorTimer) return;
  clearInterval(simulatorTimer);
  simulatorTimer = null;
  console.log("[simulator] Demo ball simulator stopped");
}
