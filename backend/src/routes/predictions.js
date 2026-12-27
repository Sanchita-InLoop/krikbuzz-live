import { Router } from 'express';
import db from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

const VALID_BUCKETS = new Set(['0-5', '6-10', '11+']);

const findMatchStmt = db.prepare('SELECT id FROM matches WHERE id = ?');

const hasBallInOverStmt = db.prepare(`
  SELECT 1
  FROM balls
  WHERE match_id = ? AND innings = ? AND "over" = ?
  LIMIT 1
`);

const findExistingPredictionStmt = db.prepare(`
  SELECT id
  FROM predictions
  WHERE match_id = ? AND user_id = ? AND innings = ? AND "over" = ?
  LIMIT 1
`);

const insertPredictionStmt = db.prepare(`
  INSERT INTO predictions (match_id, user_id, innings, "over", bucket)
  VALUES (@match_id, @user_id, @innings, @over, @bucket)
`);

const findPredictionByIdStmt = db.prepare(`
  SELECT id, match_id, user_id, innings, "over", bucket, points, created_at
  FROM predictions
  WHERE id = ?
`);

const getUserPredictionsStmt = db.prepare(`
  SELECT id, match_id, user_id, innings, "over", bucket, points, created_at
  FROM predictions
  WHERE match_id = ? AND user_id = ?
  ORDER BY innings DESC, "over" DESC
`);

const getLeaderboardStmt = db.prepare(`
  SELECT
    u.id AS user_id,
    u.name AS name,
    COALESCE(SUM(COALESCE(p.points, 0)), 0) AS total_points,
    COUNT(p.id) AS predictions_count,
    SUM(CASE WHEN p.points IS NOT NULL THEN 1 ELSE 0 END) AS scored_count,
    SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits
  FROM predictions p
  JOIN users u ON u.id = p.user_id
  WHERE p.match_id = ?
  GROUP BY u.id, u.name
  ORDER BY total_points DESC, exact_hits DESC, predictions_count DESC, u.id ASC
`);

router.get('/:id/predictions/me', requireAuth, (req, res) => {
  const match = findMatchStmt.get(req.params.id);
  if (!match) {
    return res.status(404).json({ error: 'Match not found' });
  }

  const predictions = getUserPredictionsStmt.all(match.id, req.user.id);
  return res.json({ predictions });
});

router.post('/:id/predictions', requireAuth, (req, res) => {
  const match = findMatchStmt.get(req.params.id);
  if (!match) {
    return res.status(404).json({ error: 'Match not found' });
  }

  const { innings, over, bucket } = req.body ?? {};
  const parsedInnings = Number(innings);
  const parsedOver = Number(over);

  if (!Number.isInteger(parsedInnings) || parsedInnings < 1) {
    return res.status(400).json({ error: 'innings must be a positive integer' });
  }
  if (!Number.isInteger(parsedOver) || parsedOver < 1) {
    return res.status(400).json({ error: 'over must be a positive integer' });
  }
  if (typeof bucket !== 'string' || !VALID_BUCKETS.has(bucket)) {
    return res.status(400).json({ error: "bucket must be one of '0-5', '6-10', or '11+'" });
  }

  // Lock predictions once any ball of that innings & over has already been bowled
  const overStarted = hasBallInOverStmt.get(match.id, parsedInnings, parsedOver);
  if (overStarted) {
    return res.status(400).json({
      error: `Predictions for innings ${parsedInnings}, over ${parsedOver} are locked because the over has already started.`,
    });
  }

  // Enforce one prediction per fan per over
  const existing = findExistingPredictionStmt.get(
    match.id,
    req.user.id,
    parsedInnings,
    parsedOver
  );
  if (existing) {
    return res.status(409).json({
      error: `You have already submitted a prediction for innings ${parsedInnings}, over ${parsedOver}.`,
    });
  }

  try {
    const result = insertPredictionStmt.run({
      match_id: match.id,
      user_id: req.user.id,
      innings: parsedInnings,
      over: parsedOver,
      bucket,
    });
    const prediction = findPredictionByIdStmt.get(result.lastInsertRowid);
    return res.status(201).json({ prediction });
  } catch (err) {
    if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({
        error: `You have already submitted a prediction for innings ${parsedInnings}, over ${parsedOver}.`,
      });
    }
    throw err;
  }
});

router.get('/:id/leaderboard', (req, res) => {
  const match = findMatchStmt.get(req.params.id);
  if (!match) {
    return res.status(404).json({ error: 'Match not found' });
  }

  const rows = getLeaderboardStmt.all(match.id);
  const leaderboard = rows.map((row, idx) => ({
    rank: idx + 1,
    user_id: row.user_id,
    name: row.name,
    total_points: Number(row.total_points),
    predictions_count: Number(row.predictions_count),
    scored_count: Number(row.scored_count),
    exact_hits: Number(row.exact_hits),
  }));

  return res.json({ leaderboard });
});

export default router;
