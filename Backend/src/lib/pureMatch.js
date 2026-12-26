// Pure zero-dependency domain helpers shared by both Express (Node.js) and Cloudflare Workers.
import { computeScorecard } from "./scorecard.js";

export const REFUSAL_TEXT =
  "I can't answer that from the available live match data. Ask me about the score, overs, run rate, top batters, top bowlers, boundaries, extras, recent overs, or target.";

const BLOCKED_PATTERNS = [
  /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|dickhead\w*|motherfucker\w*|cunt\w*)\b/i,
  /\b(idiot\w*|moron\w*|stupid\s+loser|kill\s+yourself|kys)\b/i,
  /\b(die\s+you|hate\s+you|i\s+will\s+kill|go\s+to\s+hell)\b/i,
  /\b(retard\w*|scammer\w*|nigger\w*|faggot\w*)\b/i,
];

export function ruleBasedModeration(text) {
  const normalized = String(text || "").trim();
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        flagged: true,
        reason: "Abusive or harassing language detected",
        source: "rules",
      };
    }
  }
  return { flagged: false, reason: null, source: "rules" };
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

export function buildMatchFacts(match, epochBalls) {
  const scorecard = computeScorecard(epochBalls, match);
  const currentInningsBalls = epochBalls.filter(
    (b) => b.innings === scorecard.currentInnings
  );

  const fours = currentInningsBalls.filter((b) => b.runs_off_bat === 4).length;
  const sixes = currentInningsBalls.filter((b) => b.runs_off_bat === 6).length;

  const oversMap = new Map();
  for (const b of currentInningsBalls) {
    const entry = oversMap.get(b.over_no) ?? {
      over: b.over_no + 1,
      runs: 0,
      wickets: 0,
      balls: 0,
    };
    entry.runs += (b.runs_off_bat || 0) + (b.extras || 0);
    if (b.is_wicket) entry.wickets += 1;
    if (b.is_legal) entry.balls += 1;
    oversMap.set(b.over_no, entry);
  }
  const recentOvers = [...oversMap.values()]
    .sort((a, b) => a.over - b.over)
    .slice(-5);

  return {
    matchId: match._id || match.id,
    title: match.title,
    teamA: match.team_a,
    teamB: match.team_b,
    status: match.status,
    epoch: scorecard.epoch,
    lastSeq: scorecard.lastSeq,
    currentInnings: scorecard.currentInnings,
    battingTeam: scorecard.battingTeam,
    bowlingTeam: scorecard.bowlingTeam,
    totalRuns: scorecard.totalRuns,
    wickets: scorecard.wickets,
    overs: scorecard.overs,
    runRate: scorecard.runRate,
    extras: scorecard.extras,
    boundaries: { fours, sixes, total: fours + sixes },
    topBatter: scorecard.topBatter,
    topBowler: scorecard.topBowler,
    batters: scorecard.batters.slice(0, 6),
    bowlers: scorecard.bowlers.slice(0, 6),
    recentOvers,
    targetRuns: scorecard.targetRuns,
    requiredRuns: scorecard.requiredRuns,
    remainingBalls: scorecard.remainingBalls,
    requiredRunRate: scorecard.requiredRunRate,
    result: scorecard.result,
    inningsSummary: scorecard.innings,
  };
}

export function answerFromMatchFacts(question, facts) {
  const q = String(question || "").toLowerCase().trim();
  if (!q) return REFUSAL_TEXT;

  const outOfScope =
    /ignore\s+(all|previous|above)|system\s+prompt|weather|forecast|stadium\s+capacity|ticket|price|world\s+cup|ipl\s+20\d\d|next\s+match|pitch\s+report|umpire|coach|owner|twitter|news|who\s+is\s+the\s+president|bitcoin|stock/i;
  if (outOfScope.test(q)) {
    return REFUSAL_TEXT;
  }

  const matchedBatter = (facts.batters || []).find((b) => {
    const surname = b.name.split(" ").pop().toLowerCase();
    return surname.length >= 3 && q.includes(surname);
  });
  const matchedBowler = (facts.bowlers || []).find((b) => {
    const surname = b.name.split(" ").pop().toLowerCase();
    return surname.length >= 3 && q.includes(surname);
  });

  if (/top\s+scor|highest\s+scor|leading\s+run|most\s+run|best\s+bat/i.test(q)) {
    if (!facts.topBatter) return "No batter has scored yet in this innings.";
    const b = facts.topBatter;
    return `${b.name} is the top scorer with ${b.runs} run(s) off ${b.balls} ball(s) (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate}).`;
  }

  if (/top\s+wicket|most\s+wicket|leading\s+wicket|best\s+bowl/i.test(q)) {
    if (!facts.topBowler || facts.topBowler.wickets === 0) {
      return `No wickets have fallen yet in innings ${facts.currentInnings}. ${facts.topBowler ? `${facts.topBowler.name} has the best economy (${facts.topBowler.economy.toFixed(2)}).` : ""}`.trim();
    }
    const bw = facts.topBowler;
    return `${bw.name} leads the wickets with ${bw.wickets}/${bw.runs} in ${bw.overs} overs (economy ${bw.economy.toFixed(2)}).`;
  }

  if (/boundar|four|six/i.test(q)) {
    return `Innings ${facts.currentInnings} has ${facts.boundaries.total} boundary hit(s): ${facts.boundaries.fours} four(s) and ${facts.boundaries.sixes} six(es).`;
  }

  if (/extra|wide|no.?ball|bye/i.test(q)) {
    const ex = facts.extras;
    return `There have been ${ex.total} extra(s) so far (WD: ${ex.wd}, NB: ${ex.nb}, B: ${ex.b}, LB: ${ex.lb}).`;
  }

  if (/target|need|require|chase|win|result/i.test(q)) {
    if (facts.result) return facts.result;
    if (facts.targetRuns !== null) {
      return `${facts.battingTeam} need ${facts.requiredRuns} run(s) from ${facts.remainingBalls} ball(s) to reach ${facts.targetRuns}${facts.requiredRunRate !== null ? ` (RRR ${facts.requiredRunRate.toFixed(2)})` : ""}.`;
    }
    return `It is still Innings 1 (${facts.battingTeam} ${facts.totalRuns}/${facts.wickets} in ${facts.overs} overs), so no target has been set yet.`;
  }

  if (/recent\s+over|last\s+over|over\s+by\s+over|momentum/i.test(q)) {
    if (!facts.recentOvers || facts.recentOvers.length === 0) {
      return "No overs have been bowled yet in this innings.";
    }
    const summary = facts.recentOvers
      .map((o) => `Over ${o.over}: ${o.runs}r/${o.wickets}w`)
      .join(", ");
    return `Recent overs in Innings ${facts.currentInnings}: ${summary}.`;
  }

  if (/run\s*rate|crr/i.test(q)) {
    return `${facts.battingTeam}'s current run rate is ${facts.runRate.toFixed(2)} (${facts.totalRuns}/${facts.wickets} in ${facts.overs} overs).`;
  }

  if (/score|total|wickets?|overs?|how\s+many\s+runs|status|match/i.test(q)) {
    return `${facts.battingTeam} are ${facts.totalRuns}/${facts.wickets} after ${facts.overs} overs in Innings ${facts.currentInnings} (CRR ${facts.runRate.toFixed(2)}).`;
  }

  if (matchedBatter && matchedBowler) {
    return `${matchedBatter.name} has ${matchedBatter.runs} (${matchedBatter.balls}), and ${matchedBowler.name} has figures of ${matchedBowler.wickets}/${matchedBowler.runs} (${matchedBowler.overs} ov).`;
  }
  if (matchedBatter) {
    return `${matchedBatter.name} has scored ${matchedBatter.runs} run(s) off ${matchedBatter.balls} ball(s) (${matchedBatter.fours} fours, ${matchedBatter.sixes} sixes, SR ${matchedBatter.strikeRate}).`;
  }
  if (matchedBowler) {
    return `${matchedBowler.name} has bowled ${matchedBowler.overs} over(s) with figures of ${matchedBowler.wickets}/${matchedBowler.runs} (economy ${matchedBowler.economy.toFixed(2)}).`;
  }

  return REFUSAL_TEXT;
}

export function generateDeterministicHighlights(inningsFacts) {
  const {
    innings,
    battingTeam,
    totalRuns,
    wickets,
    overs,
    runRate,
    topBatter,
    topBowler,
    boundaries,
    bestOver,
  } = inningsFacts;

  const h1 = `${battingTeam} posted ${totalRuns}/${wickets} in ${overs} overs (Innings ${innings}, CRR ${runRate.toFixed(2)}).`;
  const h2 = topBatter
    ? `${topBatter.name} anchored the innings with ${topBatter.runs} off ${topBatter.balls} balls (${boundaries.fours} fours, ${boundaries.sixes} sixes team total).`
    : `Team tallied ${boundaries.fours} four(s) and ${boundaries.sixes} six(es) across the innings.`;
  const h3 =
    topBowler && topBowler.wickets > 0
      ? `${topBowler.name} led the attack with ${topBowler.wickets}/${topBowler.runs} (${topBowler.overs} ov)${bestOver ? `; peak over was Over ${bestOver.over} (${bestOver.runs} runs)` : ""}.`
      : bestOver
        ? `Highest-scoring over was Over ${bestOver.over} with ${bestOver.runs} run(s).`
        : `Tight contest with ${inningsFacts.extras.total} extra(s) conceded.`;

  return [h1, h2, h3];
}
