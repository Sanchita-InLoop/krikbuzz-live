import db from '../db.js';
import { broadcast, broadcastBall } from './wsHub.js';
import { buildTemplateCommentary, generateBallCommentary } from './ai.js';

const MAX_OVERS_PER_INNINGS = 10;
const MAX_WICKETS = 10;
const SIMULATOR_INTERVAL_MS = 3000;

const TEAM_LINEUPS = {
  India: [
    'R. Sharma',
    'S. Gill',
    'V. Kohli',
    'S. Yadav',
    'R. Pant',
    'H. Pandya',
    'R. Jadeja',
    'A. Patel',
    'J. Bumrah',
    'M. Siraj',
    'A. Singh',
  ],
  Australia: [
    'T. Head',
    'D. Warner',
    'M. Marsh',
    'S. Smith',
    'G. Maxwell',
    'M. Stoinis',
    'J. Inglis',
    'P. Cummins',
    'M. Starc',
    'A. Zampa',
    'J. Hazlewood',
  ],
};

const BOWLERS_BY_TEAM = {
  India: ['J. Bumrah', 'A. Singh', 'M. Siraj', 'H. Pandya', 'R. Jadeja', 'A. Patel'],
  Australia: ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell', 'M. Stoinis'],
};

const getMatchStmt = db.prepare(`
  SELECT id, title, team_a, team_b, status, current_innings, created_at
  FROM matches
  WHERE id = ?
`);

const getAllMatchesStmt = db.prepare(`
  SELECT id, title, team_a, team_b, status, current_innings, created_at
  FROM matches
  ORDER BY created_at ASC
`);

const getMaxSeqStmt = db.prepare(`
  SELECT COALESCE(MAX(seq), 0) AS max_seq
  FROM balls
  WHERE match_id = ?
`);

const getInningsBallsStmt = db.prepare(`
  SELECT id, match_id, seq, innings, "over", ball, runs, extras, extra_type,
         is_legal, is_wicket, batsman, bowler, commentary, created_at
  FROM balls
  WHERE match_id = ? AND innings = ?
  ORDER BY seq ASC
`);

const getAllBallsStmt = db.prepare(`
  SELECT id, match_id, seq, innings, "over", ball, runs, extras, extra_type,
         is_legal, is_wicket, batsman, bowler, commentary, created_at
  FROM balls
  WHERE match_id = ?
  ORDER BY seq ASC
`);

const getOverTotalRunsStmt = db.prepare(`
  SELECT COALESCE(SUM(runs + extras), 0) AS total_runs
  FROM balls
  WHERE match_id = ? AND innings = ? AND "over" = ?
`);

const getUnscoredPredictionsStmt = db.prepare(`
  SELECT id, user_id, bucket
  FROM predictions
  WHERE match_id = ? AND innings = ? AND "over" = ? AND points IS NULL
`);

const updatePredictionPointsStmt = db.prepare(`
  UPDATE predictions
  SET points = ?
  WHERE id = ?
`);

const insertBallStmt = db.prepare(`
  INSERT INTO balls (
    match_id, seq, innings, "over", ball, runs, extras, extra_type,
    is_legal, is_wicket, batsman, bowler, commentary
  )
  VALUES (
    @match_id, @seq, @innings, @over, @ball, @runs, @extras, @extra_type,
    @is_legal, @is_wicket, @batsman, @bowler, @commentary
  )
`);

const updateBallCommentaryStmt = db.prepare(`
  UPDATE balls
  SET commentary = ?
  WHERE id = ?
`);

const updateMatchInningsStmt = db.prepare(`
  UPDATE matches
  SET current_innings = ?
  WHERE id = ?
`);

const findBallByIdStmt = db.prepare(`
  SELECT id, match_id, seq, innings, "over", ball, runs, extras, extra_type,
         is_legal, is_wicket, batsman, bowler, commentary, created_at
  FROM balls
  WHERE id = ?
`);

function getTeamsForInnings(match, innings) {
  const isOdd = innings % 2 === 1;
  return {
    battingTeam: isOdd ? match.team_a : match.team_b,
    bowlingTeam: isOdd ? match.team_b : match.team_a,
    inningsInCycle: isOdd ? 1 : 2,
    cycle: Math.ceil(innings / 2),
  };
}

function getLineup(teamName) {
  return TEAM_LINEUPS[teamName] || [
    `${teamName} Batter 1`,
    `${teamName} Batter 2`,
    `${teamName} Batter 3`,
    `${teamName} Batter 4`,
    `${teamName} Batter 5`,
    `${teamName} Batter 6`,
    `${teamName} Batter 7`,
    `${teamName} Batter 8`,
    `${teamName} Batter 9`,
    `${teamName} Batter 10`,
    `${teamName} Batter 11`,
  ];
}

function getBowlers(teamName) {
  return BOWLERS_BY_TEAM[teamName] || [
    `${teamName} Bowler 1`,
    `${teamName} Bowler 2`,
    `${teamName} Bowler 3`,
    `${teamName} Bowler 4`,
  ];
}

export function formatOvers(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const remainder = legalBalls % 6;
  return `${completed}.${remainder}`;
}

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function calculatePredictionPoints(predictedBucket, actualBucket) {
  if (predictedBucket === actualBucket) return 10;
  const order = ['0-5', '6-10', '11+'];
  const diff = Math.abs(order.indexOf(predictedBucket) - order.indexOf(actualBucket));
  return diff === 1 ? 3 : 0;
}

export function scoreCompletedOver(matchId, innings, over) {
  const { total_runs: overRuns } = getOverTotalRunsStmt.get(matchId, innings, over);
  const actualBucket = getBucketForRuns(overRuns);
  const pending = getUnscoredPredictionsStmt.all(matchId, innings, over);

  const scored = [];
  for (const pred of pending) {
    const points = calculatePredictionPoints(pred.bucket, actualBucket);
    updatePredictionPointsStmt.run(points, pred.id);
    scored.push({
      id: pred.id,
      user_id: pred.user_id,
      predicted_bucket: pred.bucket,
      actual_bucket: actualBucket,
      over_runs: overRuns,
      points,
    });
  }

  return {
    innings,
    over,
    over_runs: overRuns,
    actual_bucket: actualBucket,
    scored,
  };
}

function computeInningsTotals(balls) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let maxStartedOver = 0;

  for (const b of balls) {
    runs += (b.runs || 0) + (b.extras || 0);
    extras += b.extras || 0;
    if (b.is_wicket) wickets += 1;
    if (b.is_legal) legalBalls += 1;
    if (b.over > maxStartedOver) maxStartedOver = b.over;
  }

  return { runs, wickets, legalBalls, extras, maxStartedOver };
}

export function computeScoreboard(matchId, inningsOverride = null) {
  const match = getMatchStmt.get(matchId);
  if (!match) return null;

  const innings = inningsOverride ?? match.current_innings;
  const balls = getInningsBallsStmt.all(matchId, innings);
  const { runs, wickets, legalBalls, extras, maxStartedOver } = computeInningsTotals(balls);
  const { battingTeam, bowlingTeam, inningsInCycle, cycle } = getTeamsForInnings(match, innings);
  const { max_seq: lastSeq } = getMaxSeqStmt.get(matchId);

  let target = null;
  if (inningsInCycle === 2) {
    const prevBalls = getInningsBallsStmt.all(matchId, innings - 1);
    const prevTotals = computeInningsTotals(prevBalls);
    target = prevTotals.runs + 1;
  }

  const runRate = legalBalls > 0 ? Number(((runs * 6) / legalBalls).toFixed(2)) : 0;
  const nextOpenOver = maxStartedOver === 0 ? 1 : maxStartedOver + 1;
  const lastBall = balls.length > 0 ? balls[balls.length - 1] : null;

  return {
    match_id: matchId,
    innings,
    innings_in_cycle: inningsInCycle,
    cycle,
    batting_team: battingTeam,
    bowling_team: bowlingTeam,
    runs,
    wickets,
    legal_balls: legalBalls,
    overs: formatOvers(legalBalls),
    max_overs: MAX_OVERS_PER_INNINGS,
    run_rate: runRate,
    extras,
    target,
    last_seq: lastSeq,
    current_over: maxStartedOver || 1,
    next_open_over: nextOpenOver,
    last_ball: lastBall,
  };
}

export function getMatchesWithScoreboards() {
  const matches = getAllMatchesStmt.all();
  return matches.map((match) => ({
    ...match,
    scoreboard: computeScoreboard(match.id),
  }));
}

export function computeMatchStats(matchId) {
  const match = getMatchStmt.get(matchId);
  if (!match) return null;

  const scoreboard = computeScoreboard(matchId);
  const inningsBalls = getInningsBallsStmt.all(matchId, scoreboard.innings);
  const allBalls = getAllBallsStmt.all(matchId);

  const battersMap = new Map();
  const bowlersMap = new Map();
  const extrasBreakdown = { total: 0, wides: 0, no_balls: 0, leg_byes: 0 };
  const boundaries = { fours: 0, sixes: 0 };

  for (const b of inningsBalls) {
    const batter = b.batsman || 'Unknown';
    if (!battersMap.has(batter)) {
      battersMap.set(batter, { name: batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false });
    }
    const bs = battersMap.get(batter);
    bs.runs += b.runs || 0;
    if (b.is_legal || b.extra_type === 'NB') bs.balls += 1;
    if (b.runs === 4) {
      bs.fours += 1;
      boundaries.fours += 1;
    }
    if (b.runs === 6) {
      bs.sixes += 1;
      boundaries.sixes += 1;
    }
    if (b.is_wicket) bs.out = true;

    const bowler = b.bowler || 'Unknown';
    if (!bowlersMap.has(bowler)) {
      bowlersMap.set(bowler, { name: bowler, runs_conceded: 0, legal_balls: 0, wickets: 0 });
    }
    const bw = bowlersMap.get(bowler);
    if (b.extra_type !== 'LB') {
      bw.runs_conceded += (b.runs || 0) + (b.extras || 0);
    }
    if (b.is_legal) bw.legal_balls += 1;
    if (b.is_wicket) bw.wickets += 1;

    extrasBreakdown.total += b.extras || 0;
    if (b.extra_type === 'WD') extrasBreakdown.wides += b.extras || 0;
    if (b.extra_type === 'NB') extrasBreakdown.no_balls += b.extras || 0;
    if (b.extra_type === 'LB') extrasBreakdown.leg_byes += b.extras || 0;
  }

  const battingSummary = Array.from(battersMap.values()).sort(
    (a, b) => b.runs - a.runs || a.balls - b.balls
  );

  const bowlingSummary = Array.from(bowlersMap.values())
    .map((bw) => ({
      name: bw.name,
      wickets: bw.wickets,
      runs_conceded: bw.runs_conceded,
      overs: formatOvers(bw.legal_balls),
    }))
    .sort((a, b) => b.wickets - a.wickets || a.runs_conceded - b.runs_conceded);

  const recentBalls = inningsBalls.slice(-6).map((b) => ({
    seq: b.seq,
    over: b.over,
    ball: b.ball,
    runs: b.runs,
    extras: b.extras,
    extra_type: b.extra_type,
    is_legal: Boolean(b.is_legal),
    is_wicket: Boolean(b.is_wicket),
    batsman: b.batsman,
    bowler: b.bowler,
  }));

  return {
    match: {
      id: match.id,
      title: match.title,
      team_a: match.team_a,
      team_b: match.team_b,
      status: match.status,
      current_innings: match.current_innings,
    },
    scoreboard,
    total_balls_recorded: allBalls.length,
    top_scorer: battingSummary[0] || null,
    top_wicket_taker: bowlingSummary[0] || null,
    batting_summary: battingSummary.slice(0, 6),
    bowling_summary: bowlingSummary.slice(0, 6),
    extras_breakdown: extrasBreakdown,
    boundaries,
    recent_balls: recentBalls,
  };
}

function generateRandomDelivery() {
  const r = Math.random();
  if (r < 0.04) {
    return { runs: 0, extras: 1, extra_type: 'WD', is_legal: 0, is_wicket: 0 };
  }
  if (r < 0.06) {
    const offBat = Math.random() < 0.35 ? 4 : Math.random() < 0.5 ? 1 : 0;
    return { runs: offBat, extras: 1, extra_type: 'NB', is_legal: 0, is_wicket: 0 };
  }
  if (r < 0.07) {
    return { runs: 0, extras: 1, extra_type: 'LB', is_legal: 1, is_wicket: 0 };
  }
  if (r < 0.12) {
    return { runs: 0, extras: 0, extra_type: null, is_legal: 1, is_wicket: 1 };
  }

  const s = Math.random();
  if (s < 0.30) return { runs: 0, extras: 0, extra_type: null, is_legal: 1, is_wicket: 0 };
  if (s < 0.66) return { runs: 1, extras: 0, extra_type: null, is_legal: 1, is_wicket: 0 };
  if (s < 0.78) return { runs: 2, extras: 0, extra_type: null, is_legal: 1, is_wicket: 0 };
  if (s < 0.80) return { runs: 3, extras: 0, extra_type: null, is_legal: 1, is_wicket: 0 };
  if (s < 0.93) return { runs: 4, extras: 0, extra_type: null, is_legal: 1, is_wicket: 0 };
  return { runs: 6, extras: 0, extra_type: null, is_legal: 1, is_wicket: 0 };
}

function resolveCreasePlayers(match, innings, inningsBalls) {
  const { battingTeam, bowlingTeam } = getTeamsForInnings(match, innings);
  const lineup = getLineup(battingTeam);
  const bowlers = getBowlers(bowlingTeam);

  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextBatterIdx = 2;
  let legalCount = 0;

  for (const b of inningsBalls) {
    if (b.is_wicket) {
      strikerIdx = Math.min(nextBatterIdx, lineup.length - 1);
      nextBatterIdx += 1;
    } else if (b.runs % 2 === 1) {
      [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    }

    if (b.is_legal) {
      legalCount += 1;
      if (legalCount % 6 === 0) {
        [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
      }
    }
  }

  const currentOverIndex = Math.floor(legalCount / 6);
  return {
    batsman: lineup[strikerIdx] || lineup[0],
    bowler: bowlers[currentOverIndex % bowlers.length],
  };
}

function isInningsComplete(match, innings, totals) {
  if (totals.wickets >= MAX_WICKETS) return true;
  if (totals.legalBalls >= MAX_OVERS_PER_INNINGS * 6) return true;

  if (innings % 2 === 0) {
    const prevTotals = computeInningsTotals(getInningsBallsStmt.all(match.id, innings - 1));
    if (totals.runs > prevTotals.runs) return true;
  }

  return false;
}

const simulateTx = db.transaction((matchId, customPayload) => {
  const match = getMatchStmt.get(matchId);
  if (!match) return null;

  let innings = match.current_innings;
  let inningsBalls = getInningsBallsStmt.all(matchId, innings);
  let totals = computeInningsTotals(inningsBalls);

  // Loop forever cleanly by rolling to the next innings when one finishes, keeping seq increasing
  if (isInningsComplete(match, innings, totals)) {
    innings += 1;
    updateMatchInningsStmt.run(innings, matchId);
    inningsBalls = [];
    totals = { runs: 0, wickets: 0, legalBalls: 0, extras: 0, maxStartedOver: 0 };
  }

  const { max_seq: maxSeq } = getMaxSeqStmt.get(matchId);
  const seq = maxSeq + 1;
  const over = Math.floor(totals.legalBalls / 6) + 1;
  const ballInOver = (totals.legalBalls % 6) + 1;
  const defaults = generateRandomDelivery();
  const players = resolveCreasePlayers(match, innings, inningsBalls);

  const hasCustom = customPayload && typeof customPayload === 'object';
  const runs =
    hasCustom && Number.isInteger(customPayload.runs) && customPayload.runs >= 0
      ? customPayload.runs
      : defaults.runs;
  const extras =
    hasCustom && Number.isInteger(customPayload.extras) && customPayload.extras >= 0
      ? customPayload.extras
      : defaults.extras;
  const extra_type =
    hasCustom && customPayload.extra_type !== undefined
      ? customPayload.extra_type
      : defaults.extra_type;
  const is_legal =
    hasCustom && customPayload.is_legal !== undefined
      ? Number(Boolean(customPayload.is_legal))
      : defaults.is_legal;
  const is_wicket =
    hasCustom && customPayload.is_wicket !== undefined
      ? Number(Boolean(customPayload.is_wicket))
      : defaults.is_wicket;
  const batsman =
    hasCustom && typeof customPayload.batsman === 'string' && customPayload.batsman.trim()
      ? customPayload.batsman.trim()
      : players.batsman;
  const bowler =
    hasCustom && typeof customPayload.bowler === 'string' && customPayload.bowler.trim()
      ? customPayload.bowler.trim()
      : players.bowler;
  const initialCommentary =
    hasCustom && typeof customPayload.commentary === 'string' && customPayload.commentary.trim()
      ? customPayload.commentary.trim()
      : null;

  const insertResult = insertBallStmt.run({
    match_id: matchId,
    seq,
    innings,
    over,
    ball: ballInOver,
    runs,
    extras,
    extra_type,
    is_legal,
    is_wicket,
    batsman,
    bowler,
    commentary: initialCommentary,
  });

  const ball = findBallByIdStmt.get(insertResult.lastInsertRowid);
  const newLegalBalls = totals.legalBalls + (is_legal ? 1 : 0);
  const newWickets = totals.wickets + (is_wicket ? 1 : 0);
  const newRuns = totals.runs + runs + extras;

  let scoredResult = null;
  const overCompleted = is_legal === 1 && newLegalBalls % 6 === 0;
  const inningsJustEnded = isInningsComplete(match, innings, {
    runs: newRuns,
    wickets: newWickets,
    legalBalls: newLegalBalls,
  });

  if (overCompleted || inningsJustEnded) {
    scoredResult = scoreCompletedOver(matchId, innings, over);
  }

  const scoreboard = computeScoreboard(matchId, innings);

  return {
    ball,
    scoreboard,
    scoredResult,
    needsCommentary: !initialCommentary,
  };
});

async function attachCommentaryAsync(ball) {
  try {
    const commentary = (await generateBallCommentary(ball)) || buildTemplateCommentary(ball);
    updateBallCommentaryStmt.run(commentary, ball.id);
    broadcast(ball.match_id, {
      type: 'commentary',
      matchId: ball.match_id,
      ballId: ball.id,
      seq: Number(ball.seq),
      commentary,
    });
  } catch (err) {
    console.warn('Async commentary update skipped:', err?.message || err);
  }
}

export function simulateNextBall(matchId = 'demo', customPayload = null) {
  const result = simulateTx(matchId, customPayload);
  if (!result) return null;

  const { ball, scoreboard, scoredResult, needsCommentary } = result;

  // Broadcast immediately so live WS delivery stays well under 1 second
  broadcastBall(matchId, ball);
  broadcast(matchId, {
    type: 'scoreboard',
    matchId,
    scoreboard,
  });

  if (scoredResult && scoredResult.scored.length > 0) {
    broadcast(matchId, {
      type: 'prediction_scored',
      matchId,
      innings: scoredResult.innings,
      over: scoredResult.over,
      over_runs: scoredResult.over_runs,
      actual_bucket: scoredResult.actual_bucket,
      scored_count: scoredResult.scored.length,
    });
  }

  // Non-blocking AI commentary generation
  if (needsCommentary) {
    void attachCommentaryAsync(ball);
  }

  return {
    ball,
    scoreboard,
    scoredPredictions: scoredResult ? scoredResult.scored : [],
  };
}

const activeTimers = new Map();

export function startSimulator(matchId = 'demo', intervalMs = SIMULATOR_INTERVAL_MS) {
  if (activeTimers.has(matchId)) return activeTimers.get(matchId);

  const timer = setInterval(() => {
    try {
      simulateNextBall(matchId);
    } catch (err) {
      console.error(`Simulator error for match "${matchId}":`, err);
    }
  }, intervalMs);

  activeTimers.set(matchId, timer);
  return timer;
}

export function stopSimulator(matchId = null) {
  if (matchId) {
    const timer = activeTimers.get(matchId);
    if (timer) {
      clearInterval(timer);
      activeTimers.delete(matchId);
    }
    return;
  }

  for (const timer of activeTimers.values()) {
    clearInterval(timer);
  }
  activeTimers.clear();
}
