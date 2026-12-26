export function formatOvers(legalBalls) {
  const safeBalls = Math.max(0, legalBalls);
  return `${Math.floor(safeBalls / 6)}.${safeBalls % 6}`;
}

export function formatBallCode(ball) {
  if (ball.is_wicket) return "W";
  if (ball.extra_type === "WD") {
    return ball.extras > 1 ? `WD+${ball.extras}` : "WD";
  }
  if (ball.extra_type === "NB") {
    const total = ball.runs_off_bat + ball.extras;
    return total > 1 ? `NB+${ball.runs_off_bat}` : "NB";
  }
  if (ball.extra_type === "B") return `B${ball.extras}`;
  if (ball.extra_type === "LB") return `LB${ball.extras}`;
  return String(ball.runs_off_bat);
}

export function getBallTotalRuns(ball) {
  return (ball.runs_off_bat || 0) + (ball.extras || 0);
}

export function computeInningsStats(inningsBalls, match = {}) {
  const ordered = [...inningsBalls].sort((a, b) => a.seq - b.seq);

  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { wd: 0, nb: 0, b: 0, lb: 0, total: 0 };

  const battersMap = new Map();
  const bowlersMap = new Map();

  for (const ball of ordered) {
    const runsOffBat = ball.runs_off_bat || 0;
    const ballExtras = ball.extras || 0;
    const ballTotal = runsOffBat + ballExtras;

    totalRuns += ballTotal;
    extras.total += ballExtras;
    if (ball.extra_type === "WD") extras.wd += ballExtras;
    if (ball.extra_type === "NB") extras.nb += ballExtras;
    if (ball.extra_type === "B") extras.b += ballExtras;
    if (ball.extra_type === "LB") extras.lb += ballExtras;

    if (ball.is_legal) legalBalls += 1;
    if (ball.is_wicket) wickets += 1;

    // Batter stats: wides do not count as balls faced.
    const batter = battersMap.get(ball.batter) ?? {
      name: ball.batter,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
    };
    batter.runs += runsOffBat;
    if (ball.extra_type !== "WD") batter.balls += 1;
    if (runsOffBat === 4) batter.fours += 1;
    if (runsOffBat === 6) batter.sixes += 1;
    if (ball.is_wicket) batter.out = true;
    battersMap.set(ball.batter, batter);

    // Bowler stats: byes and leg-byes are not charged to the bowler.
    const bowler = bowlersMap.get(ball.bowler) ?? {
      name: ball.bowler,
      legalBalls: 0,
      runs: 0,
      wickets: 0,
    };
    if (ball.is_legal) bowler.legalBalls += 1;
    const chargedToBowler =
      ball.extra_type === "B" || ball.extra_type === "LB" ? 0 : ballTotal;
    bowler.runs += chargedToBowler;
    if (ball.is_wicket && ball.wicket_type !== "run out") {
      bowler.wickets += 1;
    }
    bowlersMap.set(ball.bowler, bowler);
  }

  const batters = [...battersMap.values()]
    .map((b) => ({
      ...b,
      strikeRate: b.balls > 0 ? Number(((b.runs / b.balls) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls);

  const bowlers = [...bowlersMap.values()]
    .map((b) => ({
      name: b.name,
      overs: formatOvers(b.legalBalls),
      legalBalls: b.legalBalls,
      runs: b.runs,
      wickets: b.wickets,
      economy:
        b.legalBalls > 0 ? Number(((b.runs / b.legalBalls) * 6).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy);

  const maxOvers = match.max_overs || 20;
  const maxLegalBalls = maxOvers * 6;
  const currentOverNo =
    legalBalls >= maxLegalBalls ? maxOvers - 1 : Math.floor(legalBalls / 6);

  const currentOverBalls = ordered
    .filter((ball) => ball.over_no === currentOverNo)
    .map((ball) => ({
      seq: ball.seq,
      overNo: ball.over_no,
      ballInOver: ball.ball_in_over,
      isLegal: ball.is_legal,
      code: formatBallCode(ball),
      runs: getBallTotalRuns(ball),
      isWicket: ball.is_wicket,
      shotZone: ball.shot_zone || "point",
    }));

  const runRate =
    legalBalls > 0 ? Number(((totalRuns / legalBalls) * 6).toFixed(2)) : 0;

  return {
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate,
    currentOverNo,
    extras,
    batters,
    bowlers,
    topBatter: batters[0] || null,
    topBowler: bowlers[0] || null,
    currentOverBalls,
    lastBall: ordered.length > 0 ? ordered[ordered.length - 1] : null,
  };
}

export function computeScorecard(balls, match = {}) {
  const epoch = match.match_epoch ?? 1;
  const currentInnings = match.current_innings ?? 1;
  const maxOvers = match.max_overs ?? 20;

  const epochBalls = balls
    .filter((ball) => (ball.epoch ?? 1) === epoch)
    .sort((a, b) => a.seq - b.seq);

  const innings1Balls = epochBalls.filter((b) => b.innings === 1);
  const innings2Balls = epochBalls.filter((b) => b.innings === 2);

  const innings1 = computeInningsStats(innings1Balls, match);
  const innings2 = computeInningsStats(innings2Balls, match);
  const active = currentInnings === 2 ? innings2 : innings1;

  const targetRuns =
    currentInnings === 2 ? match.target_runs ?? innings1.totalRuns + 1 : null;
  const totalBallsInInnings = maxOvers * 6;
  const remainingBalls = Math.max(0, totalBallsInInnings - active.legalBalls);
  const requiredRuns =
    targetRuns !== null ? Math.max(0, targetRuns - active.totalRuns) : null;
  const requiredRunRate =
    requiredRuns !== null && remainingBalls > 0
      ? Number(((requiredRuns / remainingBalls) * 6).toFixed(2))
      : null;

  let result = null;
  if (currentInnings === 2 && targetRuns !== null) {
    if (innings2.totalRuns >= targetRuns) {
      result = `${match.bowling_team || match.team_b || "Chasing side"} won by ${Math.max(1, 10 - innings2.wickets)} wicket(s)`;
    } else if (innings2.wickets >= 10 || innings2.legalBalls >= totalBallsInInnings) {
      const margin = targetRuns - 1 - innings2.totalRuns;
      result =
        margin === 0
          ? "Match tied"
          : `${match.batting_team || match.team_a || "Defending side"} won by ${margin} run(s)`;
    }
  }

  return {
    epoch,
    currentInnings,
    maxOvers,
    battingTeam: match.batting_team || match.team_a || "Team A",
    bowlingTeam: match.bowling_team || match.team_b || "Team B",
    totalRuns: active.totalRuns,
    wickets: active.wickets,
    legalBalls: active.legalBalls,
    overs: active.overs,
    runRate: active.runRate,
    currentOverNo: active.currentOverNo,
    extras: active.extras,
    batters: active.batters,
    bowlers: active.bowlers,
    topBatter: active.topBatter,
    topBowler: active.topBowler,
    currentOverBalls: active.currentOverBalls,
    targetRuns,
    requiredRuns,
    remainingBalls,
    requiredRunRate,
    result,
    lastSeq: match.last_seq ?? (balls.length > 0 ? balls[balls.length - 1].seq : 0),
    innings: {
      1: {
        totalRuns: innings1.totalRuns,
        wickets: innings1.wickets,
        overs: innings1.overs,
        runRate: innings1.runRate,
      },
      2: {
        totalRuns: innings2.totalRuns,
        wickets: innings2.wickets,
        overs: innings2.overs,
        runRate: innings2.runRate,
      },
    },
  };
}
