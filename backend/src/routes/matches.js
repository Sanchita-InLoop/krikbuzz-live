import { Router } from 'express';
import db from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  computeMatchStats,
  computeScoreboard,
  getMatchesWithScoreboards,
  simulateNextBall,
} from '../services/simulator.js';
import { answerMatchQuestion } from '../services/ai.js';

const router = Router();

const getMatchByIdStmt = db.prepare(`
  SELECT id, title, team_a, team_b, status, current_innings, created_at
  FROM matches
  WHERE id = ?
`);

const getBallsSinceStmt = db.prepare(`
  SELECT id, match_id, seq, innings, "over", ball, runs, extras, extra_type,
         is_legal, is_wicket, batsman, bowler, commentary, created_at
  FROM balls
  WHERE match_id = ? AND seq > ?
  ORDER BY seq ASC
`);

router.get('/', (_req, res) => {
  const matches = getMatchesWithScoreboards();
  res.json({ matches });
});

router.get('/:id', (req, res) => {
  const match = getMatchByIdStmt.get(req.params.id);
  if (!match) {
    return res.status(404).json({ error: 'Match not found' });
  }
  const scoreboard = computeScoreboard(match.id);
  return res.json({ match, scoreboard });
});

router.get('/:id/balls', (req, res) => {
  const match = getMatchByIdStmt.get(req.params.id);
  if (!match) {
    return res.status(404).json({ error: 'Match not found' });
  }

  const parsedSince = Number.parseInt(req.query.since ?? '0', 10);
  const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? parsedSince : 0;

  const balls = getBallsSinceStmt.all(match.id, since);
  return res.json({ balls });
});

router.post('/:id/simulate', requireAuth, requireRole('admin'), (req, res) => {
  const match = getMatchByIdStmt.get(req.params.id);
  if (!match) {
    return res.status(404).json({ error: 'Match not found' });
  }

  const customPayload =
    req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0
      ? req.body
      : null;

  const result = simulateNextBall(match.id, customPayload);
  return res.status(200).json(result);
});

router.post('/:id/ask', async (req, res, next) => {
  try {
    const match = getMatchByIdStmt.get(req.params.id);
    if (!match) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      return res.status(400).json({ error: 'question is required' });
    }
    if (question.length > 400) {
      return res.status(400).json({ error: 'question must be 400 characters or fewer' });
    }

    const stats = computeMatchStats(match.id);
    const answer = await answerMatchQuestion(stats, question);
    return res.json({ answer });
  } catch (err) {
    return next(err);
  }
});

export default router;
